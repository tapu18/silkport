import type { Entity } from "@minecraft/server";
import { beforeEach, expect, it, vi } from "vitest";

type Fake = {id: string; typeId: string; tags: Set<string>; location: {x: number; y: number; z: number}; dimension: {id: string}; isValid: boolean; [key: string]: unknown};
const fake = vi.hoisted(() => ({entities: [] as unknown[], commands: [] as string[], block: "stone"}));
vi.mock("@minecraft/server", () => {
  const live = () => fake.entities as Fake[];
  const chosen = (command: string) => { const tags = [...command.slice(command.lastIndexOf("@e")).matchAll(/tag=(\w+)/g)].map(([, tag]) => tag!); return live().filter(e => tags.length && tags.every(tag => e.tags.has(tag))); };
  // The few commands that the lines below delegate.
  const runCommand = (command: string) => {
    fake.commands.push(command);
    const run = command.slice(command.lastIndexOf(" run ") + 5);
    if (run.startsWith("kill")) { const gone = chosen(run); fake.entities = live().filter(e => !gone.includes(e)); return {successCount: gone.length}; }
    if (run.startsWith("setblock")) { fake.block = run.includes("dirt") ? "dirt" : "stone"; return {successCount: 1}; }
    return {successCount: 1};
  };
  Object.assign(fake, {runCommand});
  return {
    DisplaySlotId: {Sidebar: "Sidebar", List: "List", BelowName: "BelowName"}, ScoreboardIdentityType: {}, GameMode: {}, EquipmentSlot: {}, BlockPermutation: {},
    system: {currentTick: 0},
    world: {
      getDefaultSpawnLocation: () => ({x: 0, y: 0, z: 0}), getPlayers: () => [], getAllPlayers: () => [], getDynamicPropertyIds: () => [], getDynamicProperty: () => undefined, setDynamicProperty: () => {},
      scoreboard: {getObjectiveAtDisplaySlot: () => undefined, clearObjectiveAtDisplaySlot: () => undefined,
        getObjective: (id: string) => ({id, getParticipants: () => [], getScores: () => [], getScore: () => undefined, setScore: () => {}, addScore: () => {}, removeParticipant: () => true})},
      getEntity: (id: string) => live().find(e => e.id === id),
      getDimension: (id: string) => ({id: `minecraft:${id}`, isChunkLoaded: () => true, runCommand, heightRange: {min: -64, max: 320}, spawnEntity: (_: string, at: Fake["location"]) => (fake as unknown as {spawn(at: Fake["location"]): Fake}).spawn(at),
        getBlock: () => ({typeId: `minecraft:${fake.block}`, matches: (name: string) => name.replace("minecraft:", "") === fake.block, isWaterlogged: false, getComponent: () => undefined, permutation: {getAllStates: () => ({})}}),
        getEntities: ({tags = []}: {tags?: string[]} = {}) => live().filter(e => e.dimension.id === `minecraft:${id}` && tags.every(t => e.tags.has(t)))}),
    },
  };
});
// Nor scores to write to.
vi.mock("./score-projection.ts", async original => ({...await original<object>(), project: () => ({ok: true})}));
// The block that every position has.
vi.mock("./execution-host.ts", async original => {
  const actual = await original<typeof import("./execution-host.ts")>();
  return {...actual, executionHost: (...args: Parameters<typeof actual.executionHost>) => ({...actual.executionHost(...args), readBlockCandidates: () => [{kind: "block", id: `minecraft:${fake.block}`, states: {}, tag: false} as Block]})};
});
import { functionCall, RuntimeState, type Block, type CommandIR, type LineClosures } from "@je2be/core/host";
import { serializeCommandIR } from "../../core/src/command/ir-codec.ts";
import { selectorParser } from "../../bridge/src/scenario/entity-nbt-selector.ts";
import { probeHooks } from "./probe-hooks.ts";
import { ageClock } from "./age-clock.ts";
import { changeKeptRule } from "./kept-rules.ts";
import type { SkipMode, SkipOptions } from "./line-skips.ts";
import { RuntimeSession } from "./host.ts";
import { budgetFailure } from "./tick-budget.ts";

const parse = selectorParser();
let next = 0;
const add = (...tags: string[]): Fake => {
  const own = new Set(tags), entity: Fake = {id: String(-(2 ** 32) + ++next), typeId: "je2be:marker", tags: own, isValid: true, location: {x: next, y: 0, z: 0}, dimension: {id: "minecraft:overworld", isChunkLoaded: () => true} as {id: string},
    getTags: () => [...own], addTag: (tag: string) => !own.has(tag) && !!own.add(tag), removeTag: (tag: string) => own.delete(tag), getComponent: () => undefined, getDynamicProperty: () => undefined,
    getRotation: () => ({x: 0, y: 0}), getHeadLocation: () => entity.location, runCommand: (command: string) => (fake as unknown as {runCommand(command: string): unknown}).runCommand(command)};
  fake.entities.push(entity);
  return entity;
};
/** A dropped item, of which the runtime keeps the counters. */
const addItem = (...tags: string[]): Fake => {
  const kept = new Map<string, unknown>();
  return Object.assign(add(...tags), {typeId: "minecraft:item", nameTag: "", dimension: {id: "minecraft:overworld", isChunkLoaded: () => true, getPlayers: () => []}, getDynamicProperty: (key: string) => kept.get(key), getDynamicPropertyIds: () => [...kept.keys()],
    setDynamicProperty: (key: string, value: unknown) => { if (value === undefined) kept.delete(key); else kept.set(key, value); }});
};
Object.assign(fake, {spawn: (at: Fake["location"]) => {
  const entity: Fake = Object.assign(add(), {location: at, setDynamicProperty: () => {}, setRotation: () => {}, teleport: (to: Fake["location"]) => { entity.location = to; }, kill: () => { entity.isValid = false; fake.entities = fake.entities.filter(e => e !== entity); return true; }});
  return entity;
}});
beforeEach(() => { fake.entities = []; fake.commands.length = 0; fake.block = "stone"; next = 0; });

/** As the converter does, for the conditions on one place: they go through `matchBlock` (#1411), and the others through `readBlockCandidates`. */
function throughBedrock(line: ReturnType<typeof parse>): ReturnType<typeof parse> {
  if (line.source.includes("if block 1 0 0") || line.source.includes("unless block 1 0 0")) for (let ir: typeof line | undefined = line; ir; ir = ir.command?.run) {
    for (const {nodes} of ir.context) for (const {value} of nodes) if (value?.kind === "block") value.bedrockPredicate = {id: value.id, states: {}};
  }
  return line;
}

/** The session's own limit is a second of real time, which a busy machine can exceed in any tick (#1967). */
const never = () => false;

/** A world whose tick runs `t:main`. */
function world(functions: Record<string, string[]>, mode?: SkipMode, closures = false, limits: NonNullable<SkipOptions["limits"]> = {}) {
  const reports: string[] = [];
  probeHooks.skips = mode ? {mode, report: text => reports.push(text), limits} : false;
  probeHooks.closures = closures;
  const state = new RuntimeState();
  for (const name of ["o", "p"]) state.scores.addObjective(name);
  for (const [id, lines] of Object.entries(functions)) state.functions.set(id, lines.map(line => throughBedrock(parse(line))));
  const session = new RuntimeSession(state, command => ({command, completion: "synchronous"}), {continueOnUnsupported: true});
  delete probeHooks.skips;
  delete probeHooks.closures;
  const {skips} = session;
  // The fake world keeps no scores to read back.
  session.syncScores = () => {};
  /** What a chain, a sign or a Bedrock event runs: a command that is no line of a function. */
  const run = (line: string) => { complete(parse(line)); };
  /** A command that a budget stopped halfway is "executed" too. */
  const complete = (ir: CommandIR) => {
    const result = session.execute(ir, undefined, undefined, {timeExpired: never});
    expect(result.status).toBe("executed");
    if (result.status === "executed") expect(budgetFailure(result.core)).toBeUndefined();
  };
  const tick = (first?: string) => {
    const before = {...skips?.counts};
    session.beginTick(never);
    try { if (first) run(first); complete(functionCall("t:main")); } finally { session.endTick(); }
    return {ran: skips ? skips.counts.ran - before.ran! : 0, skipped: skips ? skips.counts.skipped - before.skipped! : 0};
  };
  const score = (name: string) => state.scores.get(name, "o");
  return {state, session, run, tick, score, reports, skips: () => skips!};
}

it("is on in a session unless switched off, which leaves no trace in what the lines go through", () => {
  const functions = {"t:main": ["execute if score x o matches 1 run say x"]};
  const plain = new RuntimeSession(), off = world(functions), on = world(functions, "skip");
  expect(plain.skips).toBeDefined();
  expect(plain.state.lines).toBe(plain.skips);
  expect([off.session.skips, off.state.lines]).toEqual([undefined, undefined]);
  expect(Object.hasOwn(off.state.scores, "get")).toBe(false);
  expect(Object.hasOwn(on.state.scores, "get")).toBe(true);
});

const quietTwice = (it: {tick(): {ran: number; skipped: number}}) => { it.tick(); it.tick(); return it.tick(); };

it("leaves out a call whose lines all changed nothing, and runs it again when a score it read changes", () => {
  const w = world({"t:main": ["function t:a"], "t:a": ["execute if score x o matches 1 run scoreboard players add hit o 1", "execute if score y o matches 1 run say y"]}, "skip");
  expect(quietTwice(w)).toEqual({ran: 0, skipped: 1});
  w.state.scores.set("x", "o", 1);
  // The other line of the function still did not change.
  expect(w.tick()).toEqual({ran: 2, skipped: 1});
  expect(w.score("hit")).toBe(1);
  // A line that changes something runs in every tick.
  w.tick();
  expect(w.score("hit")).toBe(2);
});

it("sees a change made earlier in the same tick, and one that is taken back later", () => {
  const w = world({"t:main": ["execute if score x o matches 1 run scoreboard players add hit o 1", "scoreboard players set x o 1", "execute if score x o matches 1 run scoreboard players add late o 1", "scoreboard players set x o 0"]}, "skip");
  for (let i = 0; i < 4; i++) w.tick();
  expect([w.score("hit"), w.score("late")]).toEqual([undefined, 4]);
});

it("does not leave out messages, times and random values, except behind a condition that stops them", () => {
  const w = world({"t:main": ["say a", "execute if score x o matches 1 run say b", "execute store result score t o run random value 1..100000", "execute store result score g o run time query gametime"]}, "skip");
  expect(quietTwice(w)).toEqual({ran: 3, skipped: 1});
  expect(fake.commands).toHaveLength(3);
});

it("follows storage by its top-level keys, also through a store before the called lines end", () => {
  const w = world({"t:main": ["data modify storage s:s a set value 1", "execute if data storage s:s {a:1} run scoreboard players set whole o 1", "execute if data storage s:s b run scoreboard players add b o 1",
    "execute store result storage s:s c int 1 run scoreboard players get x o", "execute if data storage s:s {c:2} run scoreboard players add c o 1"]}, "skip");
  w.state.scores.set("x", "o", 1);
  expect(quietTwice(w)).toMatchObject({skipped: 4});
  w.state.scores.set("x", "o", 2);
  w.tick();
  expect([w.score("c"), w.score("b"), w.score("whole")]).toEqual([1, undefined, 1]);
  (w.state.storage.writable("s:s")).value.set("b", {type: "int", value: 1});
  w.tick();
  expect(w.score("b")).toBe(1);
});

it("follows storage that is removed outside the ticks, by a command that is no function line, and by a Bedrock implementation", () => {
  const functions = {"t:main": ["execute if data storage s:s a run scoreboard players add a o 1", "function t:set"], "t:set": ["execute if score give o matches 1 run data modify storage s:s a set value 1", "scoreboard players set give o 0"], "t:clear": ["data remove storage s:s a"]};
  const removals: ((w: ReturnType<typeof world>) => void)[] = [
    w => { w.run("function t:clear"); }, w => { w.run("data remove storage s:s a"); }, w => { w.tick("data remove storage s:s a"); }, w => { w.tick("function t:clear"); },
    w => { w.session.rewriteHost.change(() => { w.state.storage.get("s:s"); w.state.storage.values.set("s:s", {type: "compound", value: new Map()}); }); },
  ];
  for (const [i, remove] of removals.entries()) for (const mode of ["skip", "check"] as const) {
    const w = world(functions, mode);
    for (let round = 1; round <= 3; round++) {
      remove(w);
      const none = w.score("a");
      for (let tick = 0; tick < 3; tick++) w.tick();
      expect(w.score("a"), `${i} ${mode} ${round}`).toBe(none);
      w.state.scores.set("give", "o", 1);
      w.tick();
      w.tick();
      expect(w.score("a"), `${i} ${mode} ${round}`).toBe((none ?? 0) + 1);
    }
    expect(w.reports).toEqual([]);
  }
});

it("compares positions, tags, entities and blocks that changed between ticks", () => {
  const w = world({"t:main": ["execute if entity @e[tag=a,x=0,y=0,z=0,distance=..5] run scoreboard players add near o 1", "execute if entity @e[tag=b] run scoreboard players add b o 1",
    "execute as @e[tag=a] if entity @s[tag=c] run scoreboard players add c o 1", "execute if block 0 0 0 minecraft:dirt run scoreboard players add dirt o 1"]}, "skip");
  const entity = add("a");
  entity.location = {x: 50, y: 0, z: 0};
  expect(quietTwice(w)).toEqual({ran: 0, skipped: 4});
  entity.location = {x: 3, y: 0, z: 0};
  expect(w.tick()).toEqual({ran: 1, skipped: 3});
  entity.tags.add("c");
  w.tick();
  add("b");
  w.tick();
  fake.block = "dirt";
  w.tick();
  expect(["near", "c", "b", "dirt"].map(w.score)).toEqual([4, 3, 2, 1]);
});

it("selects by team, and notices a member that comes, moves or leaves and a team that goes (#1976, #2028)", () => {
  for (const closures of [false, true]) for (const mode of ["skip", "check"] as const) {
    fake.entities = [];
    const w = world({"t:main": ["execute if entity @e[type=item,tag=a,team=red] run scoreboard players add red o 1", "execute if entity @e[type=item,tag=a,team=blue] run scoreboard players add blue o 1",
      "execute if entity @e[type=item,tag=a,team=] run scoreboard players add none o 1", "execute as @e[type=item,tag=a] if entity @s[team=!red] run scoreboard players add other o 1",
      "team join red @e[type=item,tag=red]"]}, mode, closures);
    const {teams} = w.state.scores, counts = () => ["red", "blue", "none", "other"].map(w.score);
    teams.add("red");
    teams.add("blue");
    const first = addItem("a").id;
    for (let i = 0; i < 3; i++) w.tick();
    expect(counts(), `${closures} ${mode}`).toEqual([undefined, undefined, 3, 3]);
    teams.join(first, "red");
    for (let i = 0; i < 3; i++) w.tick();
    expect(counts(), `${closures} ${mode}`).toEqual([3, undefined, 3, 3]);
    teams.join(first, "blue");
    for (let i = 0; i < 2; i++) w.tick();
    expect(counts(), `${closures} ${mode}`).toEqual([3, 2, 3, 5]);
    teams.remove("blue");
    for (let i = 0; i < 2; i++) w.tick();
    expect(counts(), `${closures} ${mode}`).toEqual([3, 2, 5, 7]);
    expect(w.reports).toEqual([]);
  }
});

it("asks Bedrock directly whether a block or a position is the same, and notices every change, also one that is taken back (#1878)", () => {
  const w = world({"t:main": ["execute if entity @e[tag=a,x=0,y=0,z=0,distance=..5] run scoreboard players add near o 1", "execute if block 1 0 0 minecraft:dirt run scoreboard players add dirt o 1"]}, "skip");
  const entity = add("a"), far = {x: 50, y: 0, z: 0};
  entity.location = far;
  expect(quietTwice(w)).toEqual({ran: 0, skipped: 2});
  for (const [location, block, near, dirt] of [[{x: 3, y: 0, z: 0}, "stone", 1, undefined], [far, "dirt", 1, 1], [far, "stone", 1, 1], [{x: 3, y: 0, z: 0}, "dirt", 2, 2], [far, "stone", 2, 2]] as const) {
    entity.location = location;
    fake.block = block;
    w.tick();
    expect([w.score("near"), w.score("dirt")]).toEqual([near, dirt]);
    // At rest in between, or not.
    if (near === 1) { entity.location = far; fake.block = "stone"; expect(quietTwice(w)).toEqual({ran: 0, skipped: 2}); }
  }
});

it("does not take the bounds of a run of block writes for a change of everything", () => {
  const w = world({"t:main": ["setblock 0 0 0 minecraft:dirt", "execute if entity @e[tag=a,x=0,y=0,z=0,distance=..5] run say near"]}, "skip");
  add("a").location = {x: 50, y: 0, z: 0};
  expect(quietTwice(w)).toEqual({ran: 1, skipped: 1});
  expect(Object.keys(w.skips().counts.reasons)).toEqual(["setblock"]);
  // Once at the start of each of the two ticks after the first: writing a block moves nobody.
  expect(w.skips().counts.kinds.position).toBe(2);
});

it("keeps the lines that ask for other tags when one is added and removed", () => {
  add("a"); add("b");
  const w = world({"t:main": ["tag @e[tag=a] add t", "execute if entity @e[tag=b,tag=none] run say x", "execute if entity @e[tag=t,tag=b] run say y", "tag @e[tag=t] remove t", "tag @e[tag=none] add t", "kill @e[tag=none]"]}, "skip");
  expect(quietTwice(w)).toEqual({ran: 2, skipped: 4});
  expect(fake.commands).toEqual([]);
});

it("compares only a dropped item again after a write of its counters (#1928)", () => {
  // What each tick writes is taken back in it.
  const twice = (path: string, a: string, b: string) => [a, b].map(value => `data modify entity @e[type=item,limit=1] ${path} set value ${value}`);
  const reads = ["execute if entity @e[tag=a,x=0,y=0,z=0,distance=..5] run say near", "execute if data entity @e[tag=a,limit=1] data.x run say data", "execute if block 0 0 0 minecraft:dirt run say dirt",
    "execute if entity @e[type=item,nbt={Age:7s}] run say old", "execute if data entity @e[type=item,limit=1] {PickupDelay:9s} run say delayed"];
  const counts = (writes: string[], readers = 0) => {
    fake.entities = [];
    add("a").location = {x: 50, y: 0, z: 0};
    addItem("i");
    const w = world({"t:main": [...reads, ...writes, ...reads]}, "skip"), {counts} = w.skips();
    w.run("data merge entity @e[type=item,limit=1] {Age:0s,PickupDelay:3s}");
    for (let i = 0; i < 3; i++) w.tick();
    const before = {...counts.kinds, listings: counts.listings};
    expect(w.tick(), writes[0]).toEqual({ran: writes.length + readers, skipped: 10 - readers});
    return Object.fromEntries(Object.entries({...counts.kinds, listings: counts.listings}).map(([kind, n]) => [kind, n - (before[kind as keyof typeof before] ?? 0)]));
  };
  const rest = counts(["say nothing"]);
  expect(rest).toMatchObject({listings: 1, position: 1, "field Age": 1, "field PickupDelay": 1});
  // Only the runtime writes the data of a marker, so a tick at rest does not compare it.
  expect(rest).not.toHaveProperty("field data");
  // The second write sees the first one, so the lines that read the same field run again. All the others stay as they are.
  for (const [writes, readers] of [[twice("Age", "1s", "0s"), 2], [twice("PickupDelay", "4s", "3s"), 2], [twice("Thrower", "[I;1,2,3,4]", "[I;1,2,3,5]"), 0], [twice("Owner", "[I;1,2,3,4]", "[I;1,2,3,5]"), 0]] as const) {
    const {"field Age": _age, "field PickupDelay": _delay, ...others} = counts(writes, readers), {"field Age": _, "field PickupDelay": __, ...before} = rest;
    expect(others, writes[0]).toEqual(before);
  }
});

it.each(["skip", "check"] as const)("runs the lines that read the counters of an item again after a write in the same tick (%s, #1928)", mode => {
  const item = "@e[type=item,limit=1]", w = world({"t:main": [
    `execute if score go o matches 1 run data modify entity ${item} Age set value 7s`, "execute if entity @e[type=item,nbt={Age:7s}] run scoreboard players add nbt o 1", `execute if data entity ${item} {Age:7s} run scoreboard players add data o 1`,
    `execute if score go o matches 1 run data modify entity ${item} Age set value 0s`, "execute if entity @e[type=item,nbt={Age:7s}] run scoreboard players add wrong o 1",
    `execute if score go o matches 1 run data merge entity ${item} {PickupDelay:9s,Thrower:[I;1,2,3,4],Owner:[I;5,6,7,8]}`,
    ...["{PickupDelay:9s}", "{Thrower:[I;1,2,3,4]}", "{Owner:[I;5,6,7,8]}"].map((nbt, i) => `execute if data entity ${item} ${nbt} run scoreboard players add f${i} o 1`)]}, mode);
  addItem();
  w.run(`data merge entity ${item} {Age:0s,PickupDelay:0s}`);
  for (let i = 0; i < 4; i++) w.tick();
  const names = ["nbt", "data", "wrong", "f0", "f1", "f2"];
  expect(names.map(w.score)).toEqual(names.map(() => undefined));
  w.state.scores.set("go", "o", 1);
  w.tick();
  w.tick();
  expect(names.map(w.score)).toEqual([2, 2, undefined, 2, 2, 2]);
  expect(w.reports).toEqual([]);
});

it("runs the lines of a macro every time but leaves out a call of it that changed nothing", () => {
  const w = world({"t:main": ["function t:m with storage s:s"], "t:m": ["execute if score x o matches 1 run say m"]}, "skip");
  w.state.storage.writable("s:s");
  expect(quietTwice(w)).toEqual({ran: 0, skipped: 1});
});

it("does not answer for a line whose result goes to the stores of the caller with one kept from a call without stores (#1666)", () => {
  const w = world({"t:main": ["function t:a", "execute store result score r o run function t:a"], "t:a": ["scoreboard players get x o"]}, "skip");
  const main = w.state.functions.read("t:main")!;
  if (!main.ok) throw new Error(main.error);
  // As the converter marks the calls of a pack from before Java 1.20.3.
  for (const line of main.lines) line.command!.legacyResult = true;
  w.state.scores.set("x", "o", 5);
  for (let i = 0; i < 3; i++) {
    w.tick();
    expect(w.score("r")).toBe(5);
  }
});

it("reports a line whose kept outcome is old when checking, and changes nothing else", () => {
  const w = world({"t:main": ["execute if score x o matches 1 run scoreboard players add hit o 1"]}, "check");
  expect(quietTwice(w)).toEqual({ran: 1, skipped: 1});
  expect(w.reports).toEqual([]);
  // Behind the back of the runtime.
  (w.state.scores.objectives.get("o") as Map<string, number>).set("x", 1);
  w.tick();
  expect(w.score("hit")).toBe(1);
  expect(w.skips().counts.mismatches).toBe(1);
  expect(w.reports[0]).toMatch(/^execute if score x o matches 1 .* as server: kept .*condition failed.*, ran .*, changed something \(score\)/);
});

it("stops keeping a line whose records do not pay, but not the others, and tries it again later", () => {
  const w = world({"t:main": ["scoreboard players add n o 1", "execute if score n o matches ..0 run say n", "execute if score x o matches 1 run scoreboard players add hit o 1"]}, "skip", false, {trial: 12, pause: 10, round: 1000});
  for (let i = 0; i < 9; i++) w.tick();
  const {counts} = w.skips();
  expect(counts.pauses).toBe(2);
  const before = counts.paused;
  expect(w.tick()).toEqual({ran: 0, skipped: 1});
  expect(counts.paused - before).toBe(2);
  w.state.scores.set("x", "o", 1);
  w.tick();
  // A line without a record still changes what the others read.
  expect([w.score("n"), w.score("hit")]).toEqual([11, 1]);
  let ran = 0;
  for (let i = 0; i < 10; i++) ran = Math.max(ran, w.tick().ran);
  expect(ran).toBe(3);
});

it("stops keeping any line when all together do not pay for listing the entities, and tries them again later", () => {
  for (let i = 0; i < 30; i++) add("other");
  const w = world({"t:main": ["execute if entity @e[tag=a] run scoreboard players add a o 1"]}, "skip", false, {round: 5, pause: 10});
  for (let i = 0; i < 5; i++) w.tick();
  const {counts} = w.skips(), listings = counts.listings;
  expect(counts.skipped).toBe(4);
  add("a");
  for (let i = 0; i < 10; i++) w.tick();
  expect([counts.rests, counts.rested, counts.listings - listings, w.score("a")]).toEqual([1, 10, 0, 10]);
  w.tick();
  expect([counts.listings - listings, w.score("a")]).toEqual([1, 11]);
});

it("does not wait for the end of the round when all together cost far more than they save", () => {
  for (let i = 0; i < 30; i++) add("other");
  const w = world({"t:main": ["execute if entity @e[tag=a] run scoreboard players add a o 1"]}, "skip", false, {round: 1000, debt: 1000, pause: 10});
  for (let i = 0; i < 5; i++) w.tick();
  const {counts} = w.skips();
  expect(counts.rests).toBe(0);
  w.tick();
  expect([counts.rests, counts.rested]).toEqual([1, 1]);
});

/** Functions out of lines that read and write a few shared things. */
function randomFunctions(random: () => number): Record<string, string[]> {
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  const holder = () => pick(["x", "y", "z", "@s"]), tag = () => pick(["a", "b", "c", "d"]), key = () => pick(["k", "l", "m"]), n = () => pick([0, 1, 2]);
  const age = () => pick([() => `Age:${n()}s`, () => `PickupDelay:${n()}s`])();
  const counter = () => pick([age, age, () => `Thrower:[I;0,0,0,${n()}]`, () => `Owner:[I;0,0,0,${n()}]`])();
  const select = () => pick([`@e[tag=${tag()}]`, `@e[tag=${tag()},tag=!${tag()}]`, `@e[tag=${tag()},limit=1]`, `@s[tag=${tag()}]`, `@e[tag=${tag()},scores={o=${n()}}]`, `@e[tag=${tag()},distance=..${pick([2, 4])}]`]);
  const condition = () => pick([() => `if score ${holder()} o matches ${n()}`, () => `unless score x o = ${holder()} p`, () => `if entity ${select()}`, () => `unless entity ${select()}`, () => `if data storage s:s ${key()}`,
    () => `if data storage s:s {${key()}:${n()}}`, () => `if block ${pick([0, 1])} 0 0 minecraft:${pick(["dirt", "stone"])}`, () => `if data storage s:s ${key()}.${key()}`,
    () => `if entity @e[type=item,nbt={${age()}}]`, () => `if data entity @e[type=item,tag=${tag()},limit=1] {${counter()}}`])();
  const command = (deeper: string[]) => pick([() => `scoreboard players set ${holder()} o ${n()}`, () => `scoreboard players operation ${holder()} o = ${holder()} p`, () => `scoreboard players add y p 1`, () => `scoreboard players reset ${holder()} o`,
    () => `tag ${select()} add ${tag()}`, () => `tag ${select()} remove ${tag()}`, () => `data modify storage s:s ${key()} set value ${n()}`, () => `data remove storage s:s ${key()}`, () => `data modify storage s:s ${key()} set from storage s:s ${key()}`,
    () => `data merge storage s:s {${key()}:{${key()}:${n()}}}`, () => `kill @e[tag=d,tag=c]`, () => `setblock 0 0 0 minecraft:${pick(["dirt", "stone"])}`, () => `return ${n()}`,
    () => `data merge entity @e[type=item,limit=1${pick(["", `,tag=${tag()}`])}] {${counter()}}`, () => `execute as @e[type=item] run data merge entity @s {${counter()}}`, ...deeper.map(id => () => `function ${id}`), ...deeper.map(id => () => `function ${id}`)])();
  const line = (deeper: string[]) => {
    let steps = "";
    if (random() < 0.3) steps += pick([` as @e[tag=${tag()}]`, ` as @e[tag=${tag()}] at @s`]);
    if (random() < 0.15) steps += pick([` store result score ${holder()} o`, ` store success storage s:s ${key()} int 1`]);
    for (let i = random() < 0.8 ? 1 + Math.floor(random() * 2) : 0; i; i--) steps += ` ${condition()}`;
    return `${steps ? `execute${steps} run ` : ""}${command(deeper)}`;
  };
  const lines = (count: number, deeper: string[]) => Array.from({length: count}, () => line(deeper));
  return {"t:main": [...lines(4, ["t:a", "t:b"]), "function t:a", "function t:b"], "t:a": lines(5, ["t:b", "t:c"]), "t:b": lines(4, ["t:c"]), "t:c": lines(3, [])};
}
const seeded = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/** Twelve ticks of random functions, with changes between them. The history has all that they can change. */
function playRandom(functions: Record<string, string[]>, seed: number, mode?: SkipMode, closures = false, limits?: SkipOptions["limits"], between?: (w: ReturnType<typeof world>, tick: number) => void) {
  fake.entities = []; fake.block = "stone"; next = 0;
  const random = seeded(seed + 1000), w = world(functions, mode, closures, limits), tags = ["a", "b", "c", "d"], history: unknown[] = [];
  for (let i = 0; i < 6; i++) add(...tags.filter(() => random() < 0.4));
  for (let i = 0; i < 2; i++) {
    // The runtime still knows an item with this ID from the last play.
    const {id} = addItem(...tags.filter(() => random() < 0.4));
    w.state.host!.writeEntityFields!(id, {age: 0, pickupDelay: 0});
  }
  for (let tick = 0; tick < 12; tick++) {
    between?.(w, tick);
    const outside = random(), key = "klm"[Math.floor(random() * 3)]!;
    w.tick(outside < 0.1 ? `data remove storage s:s ${key}` : outside < 0.2 ? "function t:c" : undefined);
    history.push([tick, [...w.state.scores.objectives].map(([id, scores]) => [id, [...scores].sort()]), JSON.stringify(w.state.storage.values.get("s:s"), (_, v: unknown) => v instanceof Map ? [...v].sort() : v), fake.block,
      (fake.entities as Fake[]).map(e => [e.id, [...e.tags].sort(), e.typeId === "minecraft:item" && ["Age", "PickupDelay", "Thrower", "Owner"].map(key => JSON.stringify(w.state.host!.readEntityField!(e.id, key as "Age")))])]);
    ageClock.tick++;
    // What Bedrock and players do between ticks.
    const entity = (fake.entities as Fake[])[Math.floor(random() * 6)], what = random();
    if (what < 0.15) entity?.tags.add("c"); else if (what < 0.3) entity?.tags.delete("a"); else if (what < 0.45) add("a", "b");
    else if (what < 0.55 && entity) entity.location = {...entity.location, x: 1 + random() * 4}; else if (what < 0.65) w.state.scores.set("x", "o", 1); else if (what < 0.7) fake.block = "dirt";
    else if (what < 0.8) w.run(`data remove storage s:s ${key}`); else if (what < 0.9) w.run("function t:c");
  }
  return {w, history};
}

it("gives the same scores, storage, tags and blocks as running every line, for random functions and changes between ticks", () => {
  let skipped = 0, entered = 0, paused = 0, rests = 0, checked = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const functions = randomFunctions(seeded(seed)), counts: object[] = [];
    const play = (mode?: SkipMode, closures = false, limits?: SkipOptions["limits"]) => {
      const {w, history} = playRandom(functions, seed, mode, closures, limits);
      if (mode === "check") expect(w.reports, `seed ${seed}`).toEqual([]);
      if (limits) { const {counts} = w.skips(); paused += counts.pauses; rests += counts.rests; checked += counts.checked; }
      // Comparing NBT costs enough to pause a line, and with closures that can come one run later.
      else if (mode === "skip") { skipped += w.skips().counts.skipped; const {ran, paused, skipped: left} = w.skips().counts; counts.push({ran: ran + paused, left}); }
      if (closures) entered += (w.state.closures as LineClosures).entered;
      return history;
    };
    const all = play();
    expect(play("skip"), `seed ${seed}\n${JSON.stringify(functions, null, 1)}`).toEqual(all);
    expect(play("check"), `seed ${seed}`).toEqual(all);
    // Functions run as closures (#1627), alone and with the lines left out: also the same lines are.
    expect(play(undefined, true), `seed ${seed}`).toEqual(all);
    expect(play("skip", true), `seed ${seed}`).toEqual(all);
    expect(play("check", true), `seed ${seed}`).toEqual(all);
    // Lines and whole ticks that stop being kept and are tried again.
    for (const mode of ["skip", "check"] as const) expect(play(mode, true, {trial: 20, tried: 1, pause: 2, round: 1000}), `seed ${seed}`).toEqual(all);
    for (const mode of ["skip", "check"] as const) expect(play(mode, true, {trial: 100, tried: 1, pause: 2, round: 3}), `seed ${seed}`).toEqual(all);
    expect(counts[1], `seed ${seed}`).toEqual(counts[0]);
  }
  expect(skipped).toBeGreaterThan(10_000);
  expect(entered).toBeGreaterThan(5_000);
  expect(paused).toBeGreaterThan(1_000);
  expect(rests).toBeGreaterThan(100);
  expect(checked).toBeGreaterThan(5_000);
}, 60_000);

it("does not depend on how long the lines take (#1967)", () => {
  const functions = randomFunctions(seeded(48)), {history: all} = playRandom(functions, 48);
  let now = 0;
  // Every look at the clock comes two seconds after the last one.
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now += 2000);
  try {
    // With the session's own limit, not even the first line would run.
    expect(world(functions, "skip", true).session.execute(functionCall("t:main"))).toMatchObject({status: "executed", core: {success: false, budget: {limit: "time"}}});
    for (const mode of [undefined, "skip", "check"] as const) for (const closures of [false, true]) expect(playRandom(functions, 48, mode, closures).history, `${mode} ${closures}`).toEqual(all);
  } finally { clock.mockRestore(); }
});

it("does as without it after a launch between ticks that ran out of time halfway, as from a sign (#1967)", () => {
  let stopped = 0;
  for (let seed = 1; seed <= 30; seed++) for (const closures of [false, true]) {
    const functions = randomFunctions(seeded(seed));
    const play = (mode?: SkipMode) => {
      const {w, history} = playRandom(functions, seed, mode, closures, undefined, ({session}, tick) => {
        // Outside ticks no line is left out, so this stops at the same line in every mode.
        let looks = 0;
        const result = session.execute(functionCall("t:main"), undefined, undefined, {timeExpired: () => ++looks > 2 + tick * 2});
        expect(result.status).toBe("executed");
        if (result.status === "executed" && budgetFailure(result.core) !== undefined) stopped++;
      });
      expect(w.reports, `seed ${seed}`).toEqual([]);
      return history;
    };
    const all = play();
    for (const mode of ["skip", "check"] as const) expect(play(mode), `seed ${seed} ${mode} ${closures}`).toEqual(all);
  }
  expect(stopped).toBeGreaterThan(500);
});

it("stops at Java's command limit where it does without it, and knows nothing of the lines it stopped in (#2238)", () => {
  let stopped = 0, skipped = 0;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const set = (id: string, value: number) => changeKeptRule(id, value);
  try {
    for (let seed = 1; seed <= 20; seed++) {
      const functions = randomFunctions(seeded(seed));
      const play = (mode?: SkipMode, closures = false) => {
        const {w, history} = playRandom(functions, seed, mode, closures, undefined, ({run}, tick) => {
          // Ticks without a limit in between, so that lines are kept when it comes.
          set("max_command_sequence_length", tick % 4 === 3 ? 3 + tick * 2 : 65536);
          set("max_command_forks", tick % 8 === 5 ? 2 : 65536);
          run("scoreboard players add turn p 1");
        });
        if (mode === "skip") skipped += w.skips().counts.skipped;
        stopped += warn.mock.calls.length;
        warn.mockClear();
        expect(w.reports, `seed ${seed}`).toEqual([]);
        return history;
      };
      const all = play();
      for (const closures of [false, true]) for (const mode of [undefined, "skip", "check"] as const) expect(play(mode, closures), `seed ${seed} ${mode} ${closures}`).toEqual(all);
    }
  } finally { set("max_command_sequence_length", 65536); set("max_command_forks", 65536); warn.mockRestore(); }
  expect(stopped).toBeGreaterThan(50);
  expect(skipped).toBeGreaterThan(500);
});

it.each([false, true])("does as without it with markers that wait for their spawn, and with those that become entities halfway (closures: %s, #1877)", closures => {
  const functions = {
    "t:main": ["summon marker 1 0 1 {Tags:[m]}", "execute as @e[tag=m] run function t:body", "execute if entity @e[tag=m] run scoreboard players add left o 1", "execute if entity @e[tag=kept] run scoreboard players add kept o 1",
      "summon marker 2 0 1 {Tags:[n]}", "execute as @e[tag=n] run function t:shown", "execute if entity @e[tag=late] run scoreboard players add late o 1", "kill @e[tag=n]", "execute if entity @e[tag=late] run scoreboard players add wrong o 1"],
    "t:body": ["execute if entity @s[tag=m] run scoreboard players add body o 1", "tp @s 3.5 0 3.5", "execute if entity @e[tag=m,x=3.5,y=0,z=3.5,distance=..0.5] run scoreboard players add moved o 1", "kill @s"],
    // Bedrock's own command needs the executor, so the function goes on as an entity.
    "t:shown": ["execute if entity @s[tag=late] run scoreboard players add wrong o 1", "say here", "execute if entity @s[tag=late] run scoreboard players add wrong o 1", "tag @s add late", "execute if entity @s[tag=late] run scoreboard players add seen o 1"],
  };
  const w = world(functions, "skip", closures), checked = world(functions, "check", closures);
  add("kept");
  for (const one of [w, checked]) {
    for (let i = 0; i < 6; i++) one.tick();
    expect(["left", "kept", "body", "moved", "late", "seen", "wrong"].map(one.score)).toEqual([undefined, 6, 6, 6, 6, 6, undefined]);
    expect(fake.entities).toHaveLength(1);
  }
  expect(checked.reports).toEqual([]);
});

it.each([true, false])("does the same when functions are dropped and decoded again in between, and keeps no record of dropped lines (#1987, closures: %s)", closures => {
  const names = ["a", "b", "c", "d"], functions = {
    "t:main": names.map((name, i) => `execute if score turn o matches ${i} run function t:${name}`),
    ...Object.fromEntries(names.flatMap(name => [
      [`t:${name}`, [`scoreboard players add ${name} o 1`, `execute if score x o matches 1 run scoreboard players add hit o 1`, `function t:${name}2`]],
      [`t:${name}2`, ["execute if score x o matches 1 run scoreboard players add low o 1", "execute if score y o matches 1 run say y"]],
    ])),
  };
  const run = (limit: number) => {
    const w = world({}, "skip", closures), table = w.state.functions, records: number[] = [];
    for (const [id, lines] of Object.entries(functions)) table.setEncoded(id, lines.map(source => serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: throughBedrock(parse(source))})));
    table.limit = limit;
    let dropped = 0;
    const trim = table.trim.bind(table);
    table.trim = () => { const all = trim(); dropped += all.length; return all; };
    for (let tick = 0; tick < 200; tick++) {
      w.state.scores.set("turn", "o", tick >> 1 & 3);
      w.state.scores.set("x", "o", tick % 7 === 0 ? 1 : 0);
      w.tick();
      if (tick % 8 === 7) records.push(w.skips().kept);
    }
    return {dropped, records, scores: [...names, "hit", "low"].map(w.score), reports: w.reports};
  };
  const all = run(Infinity), few = run(3000);
  expect(all.dropped).toBe(0);
  expect(few.dropped).toBeGreaterThan(50);
  expect(few.scores).toEqual(all.scores);
  expect(few.reports).toEqual([]);
  expect(Math.max(...few.records)).toBeLessThanOrEqual(Math.max(...all.records));
});
