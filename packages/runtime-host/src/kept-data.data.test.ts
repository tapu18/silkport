import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Fake = {id: string; typeId: string; isValid: boolean; properties: Map<string, unknown>; tags: Set<string>; refuse?: string | undefined; [key: string]: unknown};
const fake = vi.hoisted(() => ({entities: new Map<string, unknown>(), reads: 0, ran: (): void => {}}));
vi.mock("@minecraft/server", () => ({
  DisplaySlotId: {}, ScoreboardIdentityType: {}, GameMode: {}, BlockPermutation: {}, TextPrimitive: class {},
  system: {currentTick: 0},
  world: {
    getDefaultSpawnLocation: () => ({x: 0, y: 0, z: 0}), getPlayers: () => [], getAllPlayers: () => [],
    scoreboard: {getObjectiveAtDisplaySlot: () => undefined, getObjective: () => undefined},
    getEntity: (id: string) => fake.entities.get(id),
    getTimeOfDay: () => 0, getDay: () => 0,
    getDimension: (id: string) => ({id: `minecraft:${id}`, isChunkLoaded: () => true, getEntities: ({tags = []}: {tags?: string[]} = {}) =>
      id === "overworld" ? ([...fake.entities.values()] as Fake[]).filter(e => tags.every(tag => e.tags.has(tag))) : []}),
  },
}));
import type { Entity } from "@minecraft/server";
import { defaultExecutionBudget, executeCommand, functionCall, nbt, type LineClosures, type CommandIR, type EntityFieldUpdate, type NbtCompound } from "@je2be/core/host";
import { defaultExecutionContext, parseSnbt } from "@je2be/core";
import { selectorParser } from "../../bridge/src/scenario/entity-nbt-selector.ts";
import { readEntityField, writeCustomData } from "./entity-nbt.ts";
import { RuntimeSession } from "./host.ts";
import { probeHooks } from "./probe-hooks.ts";
import { reuseChecker, type ReuseCounts } from "./probe/reuse-compare.ts";
import { markReplaced } from "./replaced-entities.ts";
import { registerRewrite } from "./rewrites.ts";

// 同じ tick の中で覚えた marker・interaction の data（#1857）が、毎回読んだ値と同じになること。クロージャと解釈の両方で比べる。

const parse = selectorParser(), parsed = new Map<string, CommandIR>();
const line = (source: string): CommandIR => { let ir = parsed.get(source); if (!ir) parsed.set(source, ir = parse(source)); return ir; };
const compound = (source: string) => parseSnbt(source) as NbtCompound;
const types = ["je2be:marker", "je2be:interaction", "minecraft:pig"] as const;
const id = (n: number) => String(-(2 ** 32) + n);
function add(n: number, typeId: string, data?: string): Fake {
  const properties = new Map<string, unknown>(), tags = new Set(["a"]);
  const entity: Fake = {
    id: id(n), typeId, properties, tags, isValid: true, runCommand: () => { fake.ran(); return {successCount: 1}; }, kill: () => { entity.isValid = false; return fake.entities.delete(entity.id); }, location: {x: n, y: 0, z: 0}, dimension: {id: "minecraft:overworld", isChunkLoaded: () => true},
    getComponent: () => undefined, getRotation: () => ({x: 0, y: 0}), getTags: () => [...tags],
    addTag: (tag: string) => entity.refuse !== "tag" && !!tags.add(tag), removeTag: (tag: string) => tags.delete(tag),
    getDynamicProperty: (key: string) => { fake.reads++; return properties.get(key); },
    setDynamicProperty: (key: string, value: unknown) => {
      if (entity.refuse && key.includes(entity.refuse)) throw Error("refused");
      if (value === undefined) properties.delete(key); else properties.set(key, value);
    },
  };
  fake.entities.set(entity.id, entity);
  if (data) writeCustomData(entity as unknown as Entity, compound(data));
  return entity;
}

let reports: string[], counts: ReuseCounts, warned: string[];
const open = new Set<RuntimeSession>();
beforeEach(() => {
  fake.entities.clear(); fake.reads = 0; reports = []; warned = [];
  const checker = reuseChecker(message => reports.push(message));
  probeHooks.reuse = checker.observer; counts = checker.counts;
});
afterEach(() => { for (const session of open) session.endTick(); open.clear(); delete probeHooks.reuse; delete probeHooks.closures; });

function start(closures: boolean) {
  probeHooks.closures = closures;
  const session = new RuntimeSession(undefined, command => /^(?:time|say) /.test(command) ? {command, completion: "synchronous"} : undefined, {continueOnUnsupported: true, warn: message => warned.push(message)});
  session.beginTick();
  open.add(session);
  let ran = 0;
  /** Runs the lines as one function, as the entity `n`. */
  const run = (n: number, ...lines: string[]) => {
    const name = `t:f${ran++}`;
    session.state.functions.set(name, lines.map(line));
    executeCommand(session.state, functionCall(name), defaultExecutionBudget, {...defaultExecutionContext(), executor: id(n)});
    if (closures) expect((session.state.closures as LineClosures).entered).toBeGreaterThanOrEqual(ran);
  };
  const read = (n: number) => session.state.host!.readEntityField!(id(n), "data");
  const write = (n: number, update: EntityFieldUpdate) => session.state.host!.writeEntityFields!(id(n), update);
  return {session, run, read, write};
}
const both = types.flatMap(type => [true, false].map(closures => [type, closures] as const));

it.each(both)("reads the properties of a %s once in a tick, and again in the next (closures: %s)", (type, closures) => {
  add(1, type, "{a:1}");
  delete probeHooks.reuse;
  const {session, read, write} = start(closures);
  const reads = (run: () => unknown) => { fake.reads = 0; run(); return fake.reads; };
  expect(reads(() => read(1))).toBeGreaterThan(0);
  expect(reads(() => { read(1); read(1); })).toBe(0);
  write(1, {data: compound("{a:2}")});
  expect(reads(() => expect(read(1)).toEqual({value: compound("{a:2}")}))).toBe(0);
  session.endTick();
  expect(reads(() => { read(1); read(1); })).toBeGreaterThan(2);
  session.beginTick();
  expect(reads(() => read(1))).toBeGreaterThan(0);
});

it.each(both)("reads what the lines before wrote to a %s (closures: %s)", (type, closures) => {
  add(1, type, "{a:1,l:[1,2]}"); add(2, type);
  const {session, run} = start(closures);
  run(1,
    "data modify storage t:o before set from entity @s data",
    "data modify entity @s data.a set value 2",
    "data modify storage t:o set set from entity @s data.a",
    "execute if data entity @s data{a:2} run data modify entity @s data.b set from entity @s data.a",
    "data modify entity @s data.l append value 3",
    "data merge entity @s {data:{c:{d:1}}}",
    "data remove entity @s data.a",
    "execute store result entity @s data.c.d int 1 run data get entity @s data.b",
    "data modify storage t:o after set from entity @s data",
    "execute as @e[tag=a] unless data entity @s data.b run data modify entity @s data.new set value 1",
    `data modify storage t:o other set from entity @e[limit=1,tag=a,sort=furthest] data`);
  expect(session.state.storage.get("t:o")).toEqual(compound("{before:{a:1,l:[1,2]},set:2,after:{l:[1,2,3],b:2,c:{d:2}},other:{new:1}}"));
  expect([reports, counts.mismatches]).toEqual([[], 0]);
  expect(counts.hits["entity data"]).toBeGreaterThan(5);
});

it.each(both)("reads the old data of a %s after a write that failed (closures: %s)", (type, closures) => {
  const entity = add(1, type, "{a:1}");
  const {session, read, write} = start(closures);
  for (const warm of [true, false]) {
    if (warm) read(1);
    entity.refuse = "tag";
    expect(write(1, {data: compound("{a:2}"), tags: ["a", "x"]})).toMatchObject({success: false});
    entity.refuse = undefined;
    const kept = read(1);
    session.endTick();
    expect([kept, read(1)]).toEqual([{value: compound("{a:1}")}, {value: compound("{a:1}")}]);
    session.beginTick();
  }
  expect([reports, warned]).toEqual([[], []]);
});

it.each(both)("keeps infinite values of a %s, and drops only a value that cannot be saved (closures: %s)", (type, closures) => {
  add(1, type, "{a:1}");
  const {session, read, write} = start(closures);
  const infinite = nbt.compound({l: nbt.list("double", [nbt.double(Infinity), nbt.double(NaN)]), f: nbt.float(-Infinity)});
  expect(write(1, {data: infinite})).toMatchObject({success: true});
  session.endTick(); session.beginTick();
  expect([read(1), warned]).toEqual([{value: infinite}, []]);
  expect(write(1, {data: nbt.compound({bad: nbt.int(NaN), near: nbt.int(2)})})).toMatchObject({success: true});
  const kept = read(1);
  session.endTick();
  expect([kept, read(1)]).toEqual([{value: compound("{near:2}")}, {value: compound("{near:2}")}]);
  expect(warned).toEqual([expect.stringMatching(/STORE_FAILED .*bad cannot be saved/)]);
  expect(reports).toEqual([]);
  session.beginTick();
});

it.each(both)("keeps the old data of a %s that Bedrock does not take at the end of the tick, and says so once (closures: %s)", (type, closures) => {
  const entity = add(1, type, "{a:1}"); add(2, type, "{a:1}");
  const {session, read, write} = start(closures);
  for (const refuse of [":0:", ":1:", "_nbt"]) {
    for (const n of [1, 2]) write(n, {data: compound("{a:1}")});
    session.endTick(); session.beginTick();
    for (const n of [1, 2]) expect(write(n, {data: compound("{a:2}")})).toMatchObject({success: true});
    entity.refuse = refuse;
    session.endTick();
    entity.refuse = undefined;
    // One of the two generations is in use, so a refused chunk may not be one that is written.
    const old = [compound("{a:1}"), compound("{a:2}")].map(value => ({value}));
    expect(old).toContainEqual(read(1));
    if (refuse === "_nbt") expect(read(1)).toEqual(old[0]);
    expect(read(2)).toEqual(old[1]);
    session.beginTick();
  }
  expect(reports).toEqual([]);
  expect(warned.length).toBeGreaterThan(0);
  for (const line of warned) expect(line).toMatch(/^\[je2be\] STORE_FAILED command: data of entity \S+: Error: refused$/);
});

/** What the properties hold: a new ID each time, for which nothing is kept. */
let looks = 0;
const stored = (entity: Fake) => readEntityField({...entity, id: `look ${++looks}`} as unknown as Entity, "data");

it.each(both)("writes the properties of a %s once per tick, and before anything that could miss them (closures: %s)", (type, closures) => {
  const entity = add(1, type, "{a:1}"), other = add(2, type, "{a:1}");
  const {session, run} = start(closures), {setDynamicProperty} = entity;
  let writes = 0;
  entity.setDynamicProperty = (key: string, value: unknown) => { writes++; (setDynamicProperty as (...args: unknown[]) => void)(key, value); };
  const set = (a: number) => run(1, `data modify entity @s data.a set value ${a}`), value = (a: number) => ({value: compound(`{a:${a}}`)});
  for (let a = 2; a < 10; a++) set(a);
  run(1, "tag @s add b", "scoreboard objectives add o dummy", "scoreboard players set x o 1", "data modify storage t:o v set from entity @s data");
  expect([writes, stored(entity)]).toEqual([0, value(1)]);
  session.endTick();
  expect(stored(entity)).toEqual(value(9));
  expect(writes).toBe(3);
  writes = 0;
  session.beginTick(); session.endTick();
  expect(writes).toBe(0);
  session.beginTick();
  // A host operation that could unload it, or run what reads its properties.
  set(10);
  session.state.host!.killEntity!(other.id);
  expect(stored(entity)).toEqual(value(10));
  // Commands of Bedrock's: one that says something, and any other.
  const seen: unknown[] = [];
  fake.ran = () => { seen.push(stored(entity)); };
  set(11);
  run(1, "say a", "time set 1");
  fake.ran = () => {};
  expect(seen).toEqual([value(10), value(11)]);
  set(12);
  expect(() => { try { throw Error("stopped"); } finally { session.endTick(); } }).toThrow("stopped");
  expect(stored(entity)).toEqual(value(12));
  expect(reports).toEqual([]);
});

it("reports a value that was edited after it was written, and before it reached the properties", () => {
  add(1, "je2be:marker", "{a:1}");
  const {session, write} = start(true), data = compound("{a:2}");
  write(1, {data});
  data.value.set("a", nbt.int(3));
  session.endTick();
  expect(reports).toEqual([expect.stringMatching(/^entity data \S+ at .*: \.value\.a\.value kept 3, read again 2$/)]);
});

it.each(both)("does not read a %s that is gone, and reads the one that replaced it (closures: %s)", (type, closures) => {
  // The replacements outlive a test.
  const from = 100 * (1 + both.findIndex(([t, c]) => t === type && c === closures)), [one, two, three] = [from + 1, from + 2, from + 3];
  const first = add(one, type, "{a:1}"), copy = add(two, type, "{a:2}"), gone = add(three, type, "{a:3}");
  const {read, write} = start(closures);
  for (const n of [1, 2, 3]) expect(read(from + n)).toEqual({value: compound(`{a:${n}}`)});
  gone.isValid = false; fake.entities.delete(gone.id);
  expect(read(three)).toBeUndefined();
  expect(write(three, {data: compound("{a:9}")})).toMatchObject({success: false});
  expect(read(three)).toBeUndefined();
  markReplaced(first.id, copy as unknown as Entity);
  first.isValid = false; fake.entities.delete(first.id);
  expect(read(one)).toEqual({value: compound("{a:2}")});
  write(one, {data: compound("{a:5}")});
  expect([read(one), read(two)]).toEqual([{value: compound("{a:5}")}, {value: compound("{a:5}")}]);
  expect(reports).toEqual([]);
});

it.each(both)("follows a Bedrock implementation that writes the properties of a %s itself (closures: %s)", (type, closures) => {
  const entity = add(1, type, "{a:1}"), seen: unknown[] = [];
  const {session} = start(closures), name = `t:native_${type.split(":")[1]}_${closures}`;
  registerRewrite(name, [name], {functions: {[name]: ({runFunction, storage}) => {
    // Its own writes go around the host, before and after a function that reads them.
    for (const a of [2, 3]) {
      const text = [...entity.properties].find(([key]) => /:[01]:0$/.test(key))!;
      entity.properties.set(text[0], String(text[1]).replace(/(\D)[123](\D*)$/, `$1${a}$2`));
      if (a === 2) { runFunction("t:look"); seen.push(storage.get("t:o").value.get("look")); }
    }
    return 1;
  }}});
  session.state.bedrockFunctions.add(name);
  session.state.functions.set(name, []);
  session.state.functions.set("t:look", [line("data modify storage t:o look set from entity @s data.a")]);
  session.execute(functionCall("t:look"), {...defaultExecutionContext(), executor: id(1)});
  session.state.functions.set("t:outer", ["function t:look", `function ${name}`, "data modify storage t:o after set from entity @s data.a"].map(line));
  session.execute(functionCall("t:outer"), {...defaultExecutionContext(), executor: id(1)});
  expect([seen, session.state.storage.get("t:o").value.get("after")]).toEqual([[nbt.int(2)], nbt.int(3)]);
  expect(reports).toEqual([]);
});

it("gives the same after any mixture of changes as reading every time", () => {
  let seed = 1857;
  const n = (below: number) => ((seed = (seed * 48271) % 2147483647) >> 8) % below;
  const lines = Array.from({length: 600}, () => {
    const to = n(6) + 1, a = `data.${"abc"[n(3)]}`, b = `data.${"abc"[n(3)]}`, v = n(4);
    const other = `@e[tag=a,limit=1,x=${to},y=0,z=0,distance=..0.1]`;
    return [`data modify entity ${other} ${a} set value ${v}`, `data modify entity ${other} ${a} set from entity @s ${b}`, `data remove entity ${other} ${a}`,
      `execute as @e[tag=a] if data entity @s data{a:${v}} run data modify entity @s ${b} set value ${n(4)}`, `execute store result entity ${other} ${a} int 1 run data get entity @s ${b}`,
      `data modify storage t:o log append from entity ${other} data`][n(6)]!;
  });
  const results = [true, false].flatMap(closures => [true, false].map(keeping => {
    fake.entities.clear();
    for (let i = 1; i <= 6; i++) add(i, types[i % 3]!, i % 3 ? `{a:${i % 4}}` : undefined);
    const {session, run, read} = start(closures);
    if (!keeping) session.endTick();
    for (let i = 0; i < lines.length; i += 30) run(i / 30 % 6 + 1, ...lines.slice(i, i + 30));
    return [session.state.storage.get("t:o"), [1, 2, 3, 4, 5, 6].map(read)];
  }));
  for (const result of results.slice(1)) expect(result).toEqual(results[0]);
  expect((results[0]![0] as NbtCompound).value.get("log")!.value).toSatisfy((log: unknown[]) => log.length > 50 && new Set(log.map(one => JSON.stringify([...(one as NbtCompound).value]))).size > 20);
  expect([reports, counts.mismatches]).toEqual([[], 0]);
});
