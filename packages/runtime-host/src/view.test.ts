import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({remove: undefined as ((event: {removedEntityId: string}) => void) | undefined}));
vi.mock("@minecraft/server", () => ({
  system: {runTimeout: () => {}}, TextPrimitive: class {},
  world: {
    beforeEvents: {entityHurt: {subscribe: () => {}}},
    afterEvents: {entityHitEntity: {subscribe: () => {}}, entityRemove: {subscribe: (handler: typeof fake.remove) => { fake.remove = handler; }}},
  },
}));
vi.mock("./above-plates.ts", async original => ({...await original<typeof import("./above-plates.ts")>(), settleAbovePlates: () => {}}));
import type { Entity, Player, Vector3 } from "@minecraft/server";
import { nbt, serializeStorage } from "@je2be/core/host";
import { interactionEyeHeight, registerInteractions, writeInteractionFields } from "./interaction.ts";
import { lookedAtEntity } from "./view.ts";
import { setVersionRules } from "./version-rules.ts";

let next = 0;
function interaction(width: number, height: number, location: Vector3 = {x: 0.5, y: 0, z: 4.5}): Entity {
  const properties = new Map<string, unknown>([["je2be:interaction_nbt", serializeStorage(nbt.compound({width: nbt.float(width), height: nbt.float(height), response: nbt.byte(0)}))]]);
  return {
    id: `i${next++}`, typeId: "je2be:interaction", location, triggerEvent: () => {},
    getDynamicProperty: (key: string) => properties.get(key), setDynamicProperty: (key: string, value: unknown) => { properties.set(key, value); },
  } as unknown as Entity;
}

beforeEach(() => { setVersionRules({}); registerInteractions(); });

it("puts the eyes of an interaction at its feet only while it keeps the default size (#1738)", () => {
  expect([interaction(1, 1), interaction(1, 3), interaction(Math.fround(0.1), 1)].map(interactionEyeHeight)).toEqual([0, 2.5500001907348633, Math.fround(0.85)]);
  const entity = interaction(1, 3);
  writeInteractionFields(entity, {height: nbt.float(1)});
  expect(interactionEyeHeight(entity)).toBe(Math.fround(0.85));
  // Loading it again forgets that the size changed.
  fake.remove!({removedEntityId: entity.id});
  expect(interactionEyeHeight(entity)).toBe(0);
});

it("keeps the eyes at the feet for worlds before Java 1.21.2 (#1738)", () => {
  setVersionRules({lowInteractionEyes: true});
  expect(interactionEyeHeight(interaction(1, 3))).toBe(0);
});

/** What a player whose Java eyes are at `from` looks at when `hit` is the block that the ray to the eyes of `seen` meets. */
function look(seen: Entity, from: Vector3, hit: {block: Vector3; face: string; faceLocation: Vector3; borders?: number}): Entity | undefined {
  return lookedAtEntity({
    id: "p", typeId: "minecraft:player", location: {...from, y: from.y - 1.62}, isSleeping: false, getHeadLocation: () => ({...from, y: from.y - 0.1}), getViewDirection: () => ({x: 0, y: 0, z: 1}),
    dimension: {
      getEntitiesFromRay: () => [{entity: seen, distance: 3.5}],
      getBlockFromRay: (_from: Vector3, _direction: Vector3, {maxDistance}: {maxDistance: number}) => (hit.borders ?? 0) <= maxDistance ? hit : undefined,
    },
  } as unknown as Player);
}

it("lets the ray to the eyes cross every block border, and checks the hit itself (#1738)", () => {
  // The eyes are at (0.5, 1.45, 4.5), 4.25 away. BE counts block borders: 1 up and 4 ahead.
  const seen = interaction(1, 3, {x: 0.5, y: -1.1, z: 4.5}), from = {x: 0.5, y: 0, z: 0.5};
  const north = (z: number) => ({block: {x: 0, y: 1, z: 4}, face: "North", faceLocation: {x: 0.5, y: 0.4, z}, borders: 5});
  expect(look(seen, from, north(0.36))).toBeUndefined();
  expect(look(seen, from, north(0.64))).toBe(seen);
});

it("does not hide eyes that only touch a block, whatever the rounding of the hit (#1824)", () => {
  // Recorded on BDS: the hit is 6e-6 nearer than the eyes, only because of its height.
  const seen = interaction(1, 1, {x: 20020.5, y: -59, z: 20012});
  expect(look(seen, {x: 20021, y: -58.47998809814453, z: 20008.5},
    {block: {x: 20020, y: -59, z: 20012}, face: "North", faceLocation: {x: 0.5, y: 4.1961669921875e-05, z: 0}})).toBe(seen);
});

it.each([
  ["Up", "y", 1], ["South", "z", 1], ["East", "x", 1], ["Down", "y", -1], ["North", "z", -1], ["West", "x", -1],
] as const)("hides eyes behind the %s face, which BE reports at 0 (#1824)", (face, axis, outward) => {
  const block = {x: 8, y: 8, z: 8}, faceLocation = {x: 0.5, y: 0.5, z: 0.5, [axis]: 0};
  const at = (depth: number) => {
    const eyes = {x: 8.5, y: 8.5, z: 8.5, [axis]: outward > 0 ? 9 - depth : 8 + depth};
    const seen = interaction(1, 1, eyes);
    return look(seen, {...eyes, [axis]: 8.5 + 4 * outward}, {block, face, faceLocation}) === seen;
  };
  expect([0, 0.01, 0.3].map(at)).toEqual([true, false, false]);
});
