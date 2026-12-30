import { beforeEach, expect, it, vi } from "vitest";

type Listener = (event: any) => void;
const bedrock = vi.hoisted(() => ({tick: 0, loaded: true, found: new Set<string>(), before: undefined as unknown as Listener, removed: undefined as unknown as Listener, died: undefined as unknown as Listener}));
vi.mock("@minecraft/server", () => ({
  system: {get currentTick() { return bedrock.tick; }},
  world: {
    getEntity: (id: string) => bedrock.found.has(id) ? {} : undefined,
    beforeEvents: {entityRemove: {subscribe: (listener: Listener) => { bedrock.before = listener; }}},
    afterEvents: {entityRemove: {subscribe: (listener: Listener) => { bedrock.removed = listener; }}, entityDie: {subscribe: (listener: Listener) => { bedrock.died = listener; }}},
  },
}));
const { hasEnded, settleEnded, tickEnded, trackEnded } = await import("./ended-entities.ts");

const forgotten: string[] = [], kept: string[] = [];
trackEnded(() => ({tracksHolder: id => id !== "unscored", forgetHolder: id => { forgotten.push(id); }, keepHolder: id => { kept.push(id); return () => { kept.splice(kept.indexOf(id), 1); }; }}));
const remove = (id: string, typeId = "minecraft:cow") => bedrock.before({removedEntity: {id, typeId, location: {x: 1, y: 2, z: 3}, dimension: {isChunkLoaded: () => bedrock.loaded}}});
const die = (id: string, typeId = "minecraft:cow") => bedrock.died({deadEntity: {id, typeId}});
beforeEach(() => { bedrock.tick += 100; tickEnded(); forgotten.length = kept.length = 0; bedrock.loaded = true; bedrock.found.clear(); });

it("forgets an entity that ended, but not one that was unloaded or changed its dimension (#1162)", () => {
  remove("ended"); remove("unscored"); remove("player", "minecraft:player");
  bedrock.found.add("moved"); remove("moved");
  bedrock.loaded = false; remove("unloaded");
  // Its new place is asked for in the dimension that it left.
  bedrock.found.add("moved far"); remove("moved far");
  // Its chunk can be back before anyone looks.
  bedrock.loaded = true;
  // Until it is known which of them ended.
  expect(kept).toEqual(["ended", "moved", "unloaded", "moved far"]);
  settleEnded();
  expect(kept).toEqual(["ended", "moved", "moved far"]);
  expect(forgotten).toEqual(["ended"]);
  expect(["ended", "moved", "unloaded", "moved far"].map(hasEnded)).toEqual([true, false, false, false]);
  bedrock.tick += 3; tickEnded();
  expect(hasEnded("ended")).toBe(false);
  expect(forgotten).toEqual(["ended"]);
});

it("forgets a dead mob 20 ticks after its death, like Java", () => {
  die("mob"); die("dragon", "minecraft:ender_dragon"); die("player", "minecraft:player"); die("early");
  bedrock.tick += 19;
  remove("early"); bedrock.removed({removedEntityId: "early"});
  tickEnded();
  expect(forgotten).toEqual(["early"]);
  bedrock.tick++; tickEnded();
  expect(forgotten).toEqual(["early", "mob"]);
  bedrock.tick += 100; tickEnded();
  expect(forgotten).toHaveLength(2);
});
