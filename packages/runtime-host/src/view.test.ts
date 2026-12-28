import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({remove: undefined as ((event: {removedEntityId: string}) => void) | undefined}));
vi.mock("@minecraft/server", () => ({
  system: {}, TextPrimitive: class {},
  world: {
    beforeEvents: {entityHurt: {subscribe: () => {}}},
    afterEvents: {entityHitEntity: {subscribe: () => {}}, entityRemove: {subscribe: (handler: typeof fake.remove) => { fake.remove = handler; }}},
  },
}));
vi.mock("./above-plates.ts", async original => ({...await original<typeof import("./above-plates.ts")>(), settleAbovePlates: () => {}}));
import type { Entity, Player, Vector3 } from "@minecraft/server";
import { nbt, serializeStorage } from "@je2be/core/host";
import { interactionEyeHeight, registerInteractions, setLowInteractionEyes, writeInteractionFields } from "./interaction.ts";
import { lookedAtEntity } from "./view.ts";

let next = 0;
function interaction(width: number, height: number, location: Vector3 = {x: 0.5, y: 0, z: 4.5}): Entity {
  const properties = new Map<string, unknown>([["je2be:interaction_nbt", serializeStorage(nbt.compound({width: nbt.float(width), height: nbt.float(height), response: nbt.byte(0)}))]]);
  return {
    id: `i${next++}`, typeId: "je2be:interaction", location, triggerEvent: () => {},
    getDynamicProperty: (key: string) => properties.get(key), setDynamicProperty: (key: string, value: unknown) => { properties.set(key, value); },
  } as unknown as Entity;
}

beforeEach(() => { setLowInteractionEyes(false); registerInteractions(); });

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
  setLowInteractionEyes(true);
  expect(interactionEyeHeight(interaction(1, 3))).toBe(0);
});

it("lets the ray to the eyes cross every block border, and measures the hit itself (#1738)", () => {
  const seen = interaction(1, 3, {x: 0.5, y: -1.1, z: 4.5});
  // The eyes are 1.45 up and 4 ahead, 4.25 away. BE counts block borders: 1 up and 4 ahead.
  const look = (at: Vector3) => lookedAtEntity({
    id: "p", getHeadLocation: () => ({x: 0.5, y: 0, z: 0.5}), getViewDirection: () => ({x: 0, y: 0, z: 1}),
    dimension: {
      getEntitiesFromRay: () => [{entity: seen, distance: 3.5}],
      getBlockFromRay: (_from: Vector3, _direction: Vector3, {maxDistance}: {maxDistance: number}) => {
        const block = {x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z)};
        return block.x + block.y + block.z <= maxDistance ? {block, faceLocation: {x: at.x - block.x, y: at.y - block.y, z: at.z - block.z}} : undefined;
      },
    },
  } as unknown as Player);
  expect(look({x: 0.5, y: 1.4, z: 4.36})).toBeUndefined();
  expect(look({x: 0.5, y: 1.5, z: 4.64})).toBe(seen);
});
