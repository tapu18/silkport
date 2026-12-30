import type { Entity, Vector2 } from "@minecraft/server";
import { expect, it, vi } from "vitest";
vi.mock("@minecraft/server", () => ({}));
const { exactRotation, heldRotation, holdTeleported, teleportAngles, turn, wrapped, wrappedRotation } = await import("./exact-rotation.ts");

const f = Math.fround;
function entity(): Entity & {rotation: Vector2} {
  const properties = new Map<string, unknown>();
  const fake = {
    isValid: true, rotation: {x: 0, y: 0}, getRotation: () => ({...fake.rotation}), setRotation: (to: Vector2) => { fake.rotation = wrappedRotation(to); },
    getDynamicProperty: (key: string) => properties.get(key), setDynamicProperty: (key: string, value: unknown) => { if (value === undefined) properties.delete(key); else properties.set(key, value); },
  };
  return fake as unknown as Entity & {rotation: Vector2};
}

it("holds the rotation that Bedrock rounds away (#803)", () => {
  expect([wrapped(33.3), wrapped(12.7)]).toEqual([33.30000305175781, 12.699996948242188]);
  const one = entity();
  turn(one, {x: 12.7, y: 33.3});
  expect(heldRotation(one)).toEqual({x: f(12.7), y: f(33.3)});
  // Something else turned it, or only let its pitch go.
  one.rotation = {x: 0, y: one.rotation.y};
  expect(heldRotation(one)).toEqual({x: 0, y: f(33.3)});
  one.rotation = {x: 0, y: 50};
  expect(heldRotation(one)).toEqual({x: 0, y: 50});
  turn(one, {x: -30.25, y: 45.5});
  expect(one.getDynamicProperty("je2be:rotation")).toBeUndefined();
});

it("holds a yaw within the half turn that Bedrock keeps", () => {
  expect([90, 180, -180, 270, 400].map(y => exactRotation({x: 0, y}))).toEqual(Array(5).fill(undefined));
  // Bedrock loses nothing here.
  expect(wrapped(393.3)).toBe(f(393.3) - 360);
  expect(exactRotation({x: 0, y: 393.3})).toBeUndefined();
  expect(exactRotation({x: 0, y: f(179.99999)})).toEqual({x: 0, y: f(179.99999)});
});

it("reads the angles of a tp", () => {
  const read = (command: string) => teleportAngles(command, [10, 20]);
  expect(read("tp @s ~ ~ ~ ~ ~")).toEqual({self: true, place: "~ ~ ~", rotation: {x: 20, y: 10}});
  expect(read("tp 1.5 2.0 3.5 ~5 -7.5")).toEqual({self: true, place: "1.5 2.0 3.5", rotation: {x: -7.5, y: 15}});
  expect(read('teleport @e[type=je2be:marker,tag="a b"] ~1 ~ ~-.5 33.3 ~-1 true')).toEqual({self: false, place: "~1 ~ ~-.5", rotation: {x: 19, y: 33.3}});
  for (const command of ["tp @s ~ ~ ~", "tp @s @e[tag=a]", "tp @s ~ ~ ~ facing 1 2 3", "tp @a ~ ~ ~ true", "execute rotated 1 2 run tp @s ~ ~ ~ ~ ~", "tag @s add a"]) expect(read(command), command).toBeUndefined();
});

it("holds the angles of a tp for those it turned", () => {
  const [moved, other] = [entity(), entity()], getEntities = vi.fn(() => [moved, other]);
  moved.setRotation({x: 12.7, y: 33.3});
  const context = {position: [1, 2, 3], rotation: [33.3, 12.7]} as const, dimension = {getEntities} as never;
  holdTeleported(dimension, "tp @e[tag=a] ~ ~1 ~ ~ ~", context, () => undefined);
  expect(getEntities).toHaveBeenCalledWith({location: {x: 1, y: 3, z: 3}, maxDistance: 0.1});
  expect(heldRotation(moved)).toEqual({x: f(12.7), y: f(33.3)});
  expect(other.getDynamicProperty("je2be:rotation")).toBeUndefined();
  getEntities.mockClear();
  holdTeleported(dimension, "tp @e[tag=a] ~ ~ ~ 90 0", context, () => undefined);
  holdTeleported(dimension, "tp @e[tag=a] ^ ^ ^1 ~ ~", context, () => undefined);
  expect(getEntities).not.toHaveBeenCalled();
});
