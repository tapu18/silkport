import { beforeEach, expect, it, vi } from "vitest";

type Place = {x: number; y: number; z: number};
type Fake = {id: string; typeId: string; tags: string[]; location: Place; dimension: {id: string}; isValid: boolean; [key: string]: unknown};
const fake = vi.hoisted(() => ({entities: [] as unknown[], reads: 0}));
vi.mock("@minecraft/server", () => ({
  GameMode: {},
  world: {
    getEntity: (id: string) => (fake.entities as Fake[]).find(e => e.id === id),
    getDimension: (id: string) => ({id: `minecraft:${id}`, getEntities: ({tags = [], type}: {tags?: string[]; type?: string} = {}) =>
      (fake.entities as Fake[]).filter(e => e.dimension.id === `minecraft:${id}` && tags.every(tag => e.tags.includes(tag)) && (!type || e.typeId.replace("villager_v2", "villager") === type))}),
  },
}));
import { executeCommand, defaultExecutionBudget, functionCall, LineClosures, RuntimeState, type CommandIR, type ExecutionContext, type ExecutionHost, type Position } from "@je2be/core/host";
import { selectorParser } from "../../bridge/src/scenario/entity-nbt-selector.ts";
import { NATIVE_FAILED } from "./diagnostics.ts";
import { EntityRoster } from "./entity-roster.ts";

// 位置の索引（#1855）で絞った選択が、毎回全部を調べる選択と、選ぶものも順も同じになること。クロージャと解釈の両方で比べる。

const parse = selectorParser(), parsed = new Map<string, CommandIR>();
const line = (source: string): CommandIR => { let ir = parsed.get(source); if (!ir) parsed.set(source, ir = parse(source)); return ir; };
let next = 0, roster: EntityRoster;
const add = ([x, y, z]: Position, tags: string[] = ["a"], dimension = "overworld", typeId = "je2be:marker") => {
  let at: Place = {x, y, z};
  const entity = {id: String(-(2 ** 32) + ++next), typeId, tags, isValid: true, dimension: {id: `minecraft:${dimension}`}, getTags: () => [...tags], getComponent: () => undefined, getDynamicProperty: () => undefined,
    get location() { fake.reads++; return at; }, set location(to: Place) { at = to; }} as Fake;
  fake.entities.push(entity);
  return entity;
};
beforeEach(() => { fake.entities = []; fake.reads = next = 0; roster = new EntityRoster(); roster.begin(); });

/** The entities that one way of running gives to `as`, in order. */
function chosen(selector: string, context: Pick<ExecutionContext, "position" | "dimension">, entities: ExecutionHost["entities"], closures: boolean): number[] {
  const found: number[] = [];
  const state = new RuntimeState({entities, entityById: (id: string) => entities().find(e => e.id === id), unsupportedLine: () => {},
    runNative: (_: unknown, {executor}: ExecutionContext) => { found.push(Number(executor) + 2 ** 32); return {success: true, result: 1}; }} as unknown as ExecutionHost);
  state.functions.set("t:main", [line(`execute as ${selector} run say x`)]);
  const lines = closures ? state.closures = new LineClosures(state) : undefined;
  executeCommand(state, functionCall("t:main"), defaultExecutionBudget, {rotation: [0, 0], anchor: "feet", ...context});
  if (lines) expect(lines.entered).toBe(1);
  return found;
}
/** The selection from the roster, after comparing it with one that keeps nothing and is not told the range. */
function select(selector: string, position: Position = [0, 0, 0], dimension = "minecraft:overworld"): number[] {
  const context = {position, dimension};
  const expected = chosen(selector, context, hint => { const {near: _, ...rest} = hint ?? {tags: [], playersOnly: false}; return new EntityRoster().select(rest); }, false);
  // The first selection looks at the whole listing, and the second makes the cells.
  for (const closures of [false, true, false, true]) expect(chosen(selector, context, hint => roster.select(hint), closures), `${selector} ${position.join(" ")} ${closures}`).toEqual(expected);
  return expected;
}
const done = {success: true, result: 1};
const move = (entity: Fake, [x, y, z]: Position) => roster.operation("writeEntityTransform", [entity.id, {}], () => { entity.location = {x, y, z}; return done; });

it("takes entities exactly at the range, over the borders of blocks and on both sides of zero", () => {
  add([1, 0, 0]); add([-1, 0, 0]); add([1.0000001, 0, 0]); add([0, -1, 0]); add([.6, .8, 0]); add([0, 0, -1.01]); add([1e-200, 0, 0]);
  expect(select("@e[tag=a,distance=..1]")).toEqual([1, 2, 4, 5, 7]);
  expect(select("@e[distance=..1]")).toEqual([1, 2, 4, 5, 7]);
  // The square of so short a distance is 0.
  expect(select("@e[distance=..0]")).toEqual([7]);
  expect(select("@e[distance=1..1]")).toEqual([1, 2, 4, 5]);
  expect(select("@e[tag=a,distance=..0.01]", [1.005, 0, 0])).toEqual([1, 3]);
  expect(select("@e[x=2,distance=..1]")).toEqual([1, 3]);
  expect(select("@e[distance=..40]")).toHaveLength(7);
});

it("keeps the order of the listing among entities at the same distance, and applies limit after it", () => {
  // In other blocks, whose order differs from that of the entities.
  add([.5, 0, 0]); add([-.5, 0, 0]); add([0, 0, -.5]); add([0, .5, 0], ["a", "b"]); add([0, 0, 0]);
  expect(select("@e[tag=a,distance=..1]")).toEqual([1, 2, 3, 4, 5]);
  expect(select("@e[tag=a,distance=..1,sort=nearest]")).toEqual([5, 1, 2, 3, 4]);
  expect(select("@e[tag=a,distance=0.1..1,sort=nearest,limit=1]")).toEqual([1]);
  expect(select("@e[tag=a,distance=..1,sort=furthest,limit=2]")).toEqual([1, 2]);
  expect(select("@e[tag=a,tag=!b,distance=..1,limit=4]")).toEqual([1, 2, 3, 5]);
});

it("does not take an entity at the same place in another dimension", () => {
  add([0, 0, 0]); add([0, 0, 0], ["a"], "nether"); add([0, 0, 0], ["a"], "the_end");
  expect(select("@e[tag=a,distance=..1]")).toEqual([1]);
  expect(select("@e[tag=a,distance=..1]", [0, 0, 0], "minecraft:the_nether")).toEqual([2]);
  expect(select("@e[distance=..1]", [0, 0, 0], "minecraft:the_end")).toEqual([3]);
});

it("follows moves, summons, kills and tags inside the tick", () => {
  const first = add([0, 0, 0]), second = add([5, 0, 0]), near = () => select("@e[tag=a,distance=..0.5,sort=nearest]");
  expect(near()).toEqual([1]);
  move(second, [.2, 0, 0]);
  expect(near()).toEqual([1, 2]);
  roster.native("tp @s 9 0 0", () => { first.location = {x: 9, y: 0, z: 0}; return done; }, "overworld");
  expect(near()).toEqual([2]);
  roster.moving(() => { first.location = {x: 0, y: 0, z: 0}; });
  expect(near()).toEqual([1, 2]);
  const summon = (at: Position) => roster.operation("summonMarker", [], () => ({success: true, entity: add(at).id}));
  summon([-.1, 0, 0]); summon([3, 0, 0]);
  expect(near()).toEqual([1, 3, 2]);
  roster.removing(new Set([first.id]), () => { fake.entities = (fake.entities as Fake[]).filter(e => e !== first); });
  expect(near()).toEqual([3, 2]);
  roster.retag("a", () => { second.tags.pop(); });
  expect(near()).toEqual([3]);
  // The size of an interaction can lift it off a plate or put it back.
  roster.operation("writeEntityFields", [second.id, {interactionFields: {}}], () => { second.location = {x: 8, y: 0, z: 0}; return done; });
  expect(select("@e[distance=..0.5]")).toEqual([3]);
  roster.changing(() => { second.location = {x: 0, y: 0, z: 0}; expect(select("@e[distance=..0.5]")).toEqual([2, 3]); second.location = {x: 8, y: 0, z: 0}; });
  expect(select("@e[distance=..0.5]")).toEqual([3]);
});

it("gives an entity taken before a move its position after it", () => {
  const entity = add([0, 0, 0]), hint = {tags: ["a"], playersOnly: false, near: {position: [0, 0, 0] as Position, dimension: "minecraft:overworld", max: 1}};
  const [before] = roster.select({tags: ["a"], playersOnly: false}), [read] = roster.select(hint);
  expect(read!.position).toEqual([0, 0, 0]);
  move(entity, [3, 0, 0]);
  expect(before!.position).toEqual([3, 0, 0]);
  // What was read stays, as for any wrapper.
  expect(read!.position).toEqual([0, 0, 0]);
});

it("reads the position of each entity once until something may move one", () => {
  for (let n = 0; n < 64; n++) add([n % 8, 0, n >> 3]);
  const near = (n: number) => roster.select({tags: ["a"], playersOnly: false, near: {position: [n % 8, 0, n >> 3], dimension: "minecraft:overworld", max: .01}});
  fake.reads = 0;
  for (let n = 0; n < 64; n++) expect(near(n).map(e => e.position)).toEqual([[n % 8, 0, n >> 3]]);
  roster.operation("writeEntityFields", [String(-(2 ** 32) + 1), {data: {}}], () => done);
  near(0);
  expect(fake.reads).toBe(64);
});

it("looks beyond the world border too", () => {
  add([1e15, 0, 0]); add([4e7, 0, 0]); add([-29999984, 5, 29999984]);
  expect(select("@e[distance=..1]", [1e15, 0, 0])).toEqual([1]);
  expect(select("@e[distance=..1]", [4e7 + 1, 0, 0])).toEqual([2]);
  expect(select("@e[distance=..0.01]", [-29999984, 5, 29999984])).toEqual([3]);
});

it("chooses the same after any mixture of changes", () => {
  let seed = 1855;
  const n = (below: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % below, pick = <T>(of: readonly T[]): T => of[n(of.length)]!;
  const at = (): Position => [n(9) / 2 - 2, n(3) / 2 - .5, n(9) / 2 - 2], place = () => { const [x, y, z] = at(); return {x, y, z}; };
  const tags = () => ["a", "b"].filter(() => n(2)), entities = () => fake.entities as Fake[];
  const summon = () => add(at(), tags(), pick(["overworld", "overworld", "nether"]), pick(["je2be:marker", "minecraft:pig", "minecraft:item", "minecraft:villager", "minecraft:villager_v2"]));
  for (let i = 0; i < 40; i++) summon();
  let taken = 0;
  for (let i = 0; i < 1500; i++) {
    const entity = pick(entities()), all = pick([true, false]);
    pick([
      () => move(entity, at()),
      () => { roster.native("tp @s 0 0 0", () => { if (all) { entity.location = place(); return done; } return {success: false, error: NATIVE_FAILED}; }, pick(["overworld", undefined])); },
      () => { roster.operation("summonMarker", [], () => ({success: true, entity: summon().id})); },
      () => { if (entities().length > 30) roster.removing(new Set([entity.id]), () => { fake.entities = entities().filter(e => e !== entity); }); },
      () => { roster.retag("b", () => { const i = entity.tags.indexOf("b"); if (i < 0) entity.tags.push("b"); else entity.tags.splice(i, 1); }); },
      () => { roster.operation("writeEntityFields", [entity.id, {data: {}}], () => done); },
      // The event of a mob is taken to change anything.
      () => { roster.operation("writeEntityFields", [entity.id, {age: 0}], () => { if (entity.typeId !== "minecraft:item") entity.location = place(); return done; }); },
      () => { roster.native("setblock 0 0 0 stone", () => { entity.location = place(); return done; }); },
      () => { roster.end(); entity.location = place(); roster.begin(); },
    ])();
    const args = [pick(["", "tag=a,", "tag=a,tag=!b,", "type=marker,", "type=marker,tag=b,", "type=!marker,", "type=item,", "type=villager,", "type=villager,tag=!a,"]), `distance=${pick(["..0.01", "..0.5", "..1", "0.5..1", "..2", "..5"])}`, pick(["", ",sort=nearest", ",sort=furthest", ",limit=2", ",sort=nearest,limit=1"])];
    const type = pick(["item", "villager", "marker", "pig"]);
    taken += select(`@e[type=${type}${args[2]}]`).length;
    taken += select(`@e[${args.join("")}]`, at(), pick(["minecraft:overworld", "minecraft:overworld", "minecraft:the_nether"])).length;
  }
  expect(taken).toBeGreaterThan(1000);
});
