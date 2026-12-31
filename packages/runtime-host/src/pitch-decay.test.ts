import { expect, it } from "vitest";
import { foreignPitch, turningTeleport } from "./pitch-decay.ts";

it("tells a pitch that a command wrote from one that only decays (#603)", () => {
  // Before the entity tick, the actual pitch is what was written.
  expect(foreignPitch(-60, -60, false)).toBeUndefined();
  expect(foreignPitch(20, -60, false)).toBe(20);
  expect(foreignPitch(-50, -60, false)).toBe(-50);
  expect(foreignPitch(0, -60, false)).toBe(0);
  // After it, the actual pitch is 10 degrees nearer to 0.
  expect(foreignPitch(-50, -60, true)).toBeUndefined();
  expect(foreignPitch(-60, -60, true)).toBeUndefined();
  expect(foreignPitch(-40, -60, true)).toBe(-50);
  expect(foreignPitch(Math.fround(23.3), 0, true)).toBe(33.3);
  expect(foreignPitch(0, 8, true)).toBeUndefined();
  expect(foreignPitch(0, 45, true)).toBe(0);
});

it("reads the pitch that Bedrock's tp limits to 89 degrees as Java's 90 (#603)", () => {
  expect(foreignPitch(89, 0, false)).toBe(90);
  expect(foreignPitch(-79, 0, true)).toBe(-90);
  expect(foreignPitch(89, 90, false)).toBeUndefined();
  expect(foreignPitch(79, 90, true)).toBeUndefined();
});

it("finds the teleports that turn (#603)", () => {
  const plain = ["tp @s ~ ~1 ~", "tp ~ ~ ~", "teleport @e[tag=a,r=5] 1.5 -60 2", "execute as @a run tp @s ^ ^ ^4", "say tp"];
  expect(plain.map(turningTeleport)).toEqual(plain.map(() => undefined));
  expect(["tp @s ~ ~ ~ 0 5", "tp @s @e[tag=a]", "execute as @a run tp @s ~ ~ ~ facing @p"].map(turningTeleport)).toEqual([{self: true, steep: false}, {self: true, steep: false}, {self: true, steep: false}]);
  expect(["tp @e[tag=a] @s", "tp @e[tag=a]", "tp @e[tag=\"a b\"] 1 2 3 4 5"].map(turningTeleport)).toEqual([{self: false, steep: false}, {self: false, steep: false}, {self: false, steep: false}]);
  expect(["tp @e[tag=a] 1 2 3 0 -90", "tp @s ~ ~ ~ ~ ~5", "tp @s ~ ~ ~ ~ ~", "tp @s ~ ~ ~ 90 45"].map(command => turningTeleport(command)?.steep)).toEqual([true, true, true, false]);
});
