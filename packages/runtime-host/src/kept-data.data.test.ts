import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Fake = {id: string; typeId: string; isValid: boolean; properties: Map<string, unknown>; tags: Set<string>; refuse?: string | undefined; [key: string]: unknown};
const fake = vi.hoisted(() => ({entities: new Map<string, unknown>(), reads: 0}));
vi.mock("@minecraft/server", () => ({
  DisplaySlotId: {}, ScoreboardIdentityType: {}, GameMode: {}, BlockPermutation: {}, TextPrimitive: class {},
  system: {currentTick: 0},
  world: {
    getDefaultSpawnLocation: () => ({x: 0, y: 0, z: 0}), getPlayers: () => [], getAllPlayers: () => [],
    scoreboard: {getObjectiveAtDisplaySlot: () => undefined, getObjective: () => undefined},
    getEntity: (id: string) => fake.entities.get(id),
    getDimension: (id: string) => ({id: `minecraft:${id}`, isChunkLoaded: () => true, getEntities: ({tags = []}: {tags?: string[]} = {}) =>
      id === "overworld" ? ([...fake.entities.values()] as Fake[]).filter(e => tags.every(tag => e.tags.has(tag))) : []}),
  },
}));
import type { Entity } from "@minecraft/server";
import { defaultExecutionBudget, executeCommand, functionCall, nbt, type LineClosures, type CommandIR, type EntityFieldUpdate, type NbtCompound } from "@je2be/core/host";
import { defaultExecutionContext, parseSnbt } from "@je2be/core";
import { selectorParser } from "../../bridge/src/scenario/entity-nbt-selector.ts";
import { writeCustomData } from "./entity-nbt.ts";
import { RuntimeSession } from "./host.ts";
import { probeHooks } from "./probe-hooks.ts";
import { reuseChecker, type ReuseCounts } from "./probe/reuse-compare.ts";
import { markReplaced } from "./replaced-entities.ts";
import { registerRewrite } from "./rewrites.ts";

// 同じ tick の中で覚えた marker・interaction の data（#1857）が、毎回読んだ値と同じになること。クロージャと解釈の両方で比べる。

const parse = selectorParser(), parsed = new Map<string, CommandIR>();
const line = (source: string): CommandIR => { let ir = parsed.get(source); if (!ir) parsed.set(source, ir = parse(source)); return ir; };
const compound = (source: string) => parseSnbt(source) as NbtCompound;
const types = ["je2be:marker", "je2be:interaction"] as const;
const id = (n: number) => String(-(2 ** 32) + n);
function add(n: number, typeId: string, data?: string): Fake {
  const properties = new Map<string, unknown>(), tags = new Set(["a"]);
  const entity: Fake = {
    id: id(n), typeId, properties, tags, isValid: true, location: {x: n, y: 0, z: 0}, dimension: {id: "minecraft:overworld", isChunkLoaded: () => true},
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

let reports: string[], counts: ReuseCounts;
beforeEach(() => {
  fake.entities.clear(); fake.reads = 0; reports = [];
  const checker = reuseChecker(message => reports.push(message));
  probeHooks.reuse = checker.observer; counts = checker.counts;
});
afterEach(() => { delete probeHooks.reuse; delete probeHooks.closures; });

function start(closures: boolean) {
  probeHooks.closures = closures;
  const session = new RuntimeSession(undefined, undefined, {continueOnUnsupported: true});
  session.beginTick();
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

it.each(both)("reads the old data of a %s after a write that failed, wherever it stopped (closures: %s)", (type, closures) => {
  const entity = add(1, type, "{a:1}");
  const {session, read, write} = start(closures);
  // In the chunks or the commit of the write, or in the tags after it, when the data is put back.
  for (const refuse of ["tag", ":0:", ":1:", "_nbt"]) for (const warm of [true, false]) {
    write(1, {data: compound("{a:1}")});
    if (!warm) { session.endTick(); session.beginTick(); }
    entity.refuse = refuse;
    const {success} = write(1, {data: compound("{a:2}"), tags: ["a", "x"]});
    entity.refuse = undefined;
    entity.tags.delete("x");
    const kept = read(1);
    session.endTick();
    expect(kept, refuse).toEqual(read(1));
    session.beginTick();
    if (refuse === "tag" || refuse === "_nbt") expect([success, kept]).toEqual([false, {value: compound("{a:1}")}]);
  }
  expect(reports).toEqual([]);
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
  const {session} = start(closures), name = `t:native_${type.slice(6)}_${closures}`;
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
    for (let i = 1; i <= 6; i++) add(i, types[i % 2]!, i % 3 ? `{a:${i % 4}}` : undefined);
    const {session, run, read} = start(closures);
    if (!keeping) session.endTick();
    for (let i = 0; i < lines.length; i += 30) run(i / 30 % 6 + 1, ...lines.slice(i, i + 30));
    return [session.state.storage.get("t:o"), [1, 2, 3, 4, 5, 6].map(read)];
  }));
  for (const result of results.slice(1)) expect(result).toEqual(results[0]);
  expect((results[0]![0] as NbtCompound).value.get("log")!.value).toSatisfy((log: unknown[]) => log.length > 50 && new Set(log.map(one => JSON.stringify([...(one as NbtCompound).value]))).size > 20);
  expect([reports, counts.mismatches]).toEqual([[], 0]);
});
