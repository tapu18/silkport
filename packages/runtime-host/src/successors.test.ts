import { beforeEach, expect, it, vi } from "vitest";

type Listener = (event: any) => void;
const bedrock = vi.hoisted(() => ({here: [] as any[], removed: undefined as unknown as Listener, spawned: undefined as unknown as Listener}));
vi.mock("@minecraft/server", () => ({
  EntityInitializationCause: {Born: "Born", Event: "Event", Transformed: "Transformed"},
  system: {currentTick: 0},
  world: {
    getDimension: () => ({getEntities: () => bedrock.here}),
    beforeEvents: {entityRemove: {subscribe: (run: Listener) => { bedrock.removed = run; }}},
    afterEvents: {entitySpawn: {subscribe: (run: Listener) => { bedrock.spawned = run; }}},
  },
}));
const { system } = await import("@minecraft/server");
const { bequeath, settleSuccessors, trackSuccessors } = await import("./successors.ts");
trackSuccessors();
const taken: string[] = [];
bequeath(from => to => { taken.push(`${from.id}>${to.id}`); });

/** IDs of the first session: the larger the count, the newer. */
const idOf = (count: number) => String(-2 * 2 ** 32 + count);
const mob = (count: number, type: string, x = 0, dimension = "minecraft:overworld") => ({id: idOf(count), typeId: `minecraft:${type}`, isValid: true, location: {x, y: 0, z: 0}, dimension: {id: dimension}});
const pairs = (...counts: [number, number][]) => counts.map(([from, to]) => `${idOf(from)}>${idOf(to)}`);
let count = 0;
beforeEach(() => { (system as {currentTick: number}).currentTick++; taken.length = 0; bedrock.here = []; count += 100; bedrock.spawned({entity: mob(count, "cow"), cause: "Spawned"}); });

it("hands over before the commands of the tick, and not again with the event (#2286)", () => {
  const old = mob(count - 1, "pig"), next = mob(count + 1, "zombie_pigman");
  bedrock.removed({removedEntity: old});
  // One that stood there before, and what a mob can drop, are not what it turned into.
  bedrock.here = [mob(count - 2, "cow"), mob(count + 2, "item"), mob(count + 3, "xp_orb"), mob(count + 4, "cow", 0.5), next];
  settleSuccessors();
  expect(taken).toEqual(pairs([count - 1, count + 1]));
  bedrock.spawned({entity: next, cause: "Transformed"});
  expect(taken).toHaveLength(1);
});

it("hands over with the event what changed after the commands", () => {
  settleSuccessors();
  bedrock.removed({removedEntity: mob(count - 1, "zombie")});
  bedrock.spawned({entity: mob(count + 1, "drowned"), cause: "Event"});
  bedrock.spawned({entity: mob(count + 2, "drowned"), cause: "Spawned"});
  bedrock.spawned({entity: mob(count + 3, "drowned", 0, "minecraft:nether"), cause: "Event"});
  expect(taken).toEqual(pairs([count - 1, count + 1]));
});

it("takes the nearest slime for a part that Bedrock moved out of a block", () => {
  bedrock.removed({removedEntity: mob(count - 2, "slime", 0)});
  bedrock.removed({removedEntity: mob(count - 1, "slime", 5)});
  bedrock.here = [mob(count + 1, "slime", 2), mob(count + 2, "slime", 3), mob(count + 3, "slime", 9.5), mob(count + 4, "magma_cube", 0.5)];
  settleSuccessors();
  expect(taken).toEqual(pairs([count - 2, count + 1], [count - 1, count + 2]));
});

it("forgets what left in an earlier tick", () => {
  bedrock.removed({removedEntity: mob(count - 1, "pig")});
  (system as {currentTick: number}).currentTick++;
  bedrock.here = [mob(count + 1, "zombie_pigman")];
  settleSuccessors();
  bedrock.spawned({entity: bedrock.here[0], cause: "Transformed"});
  expect(taken).toEqual([]);
});
