import { expect, it } from "vitest";
import { changedJavaDamageTypes, damageType, damageTypeIds, naturalDamageType, scaleDamage, unscaleDamage } from "./types.ts";

it("covers Java 26.3's damage types with causes that scripts may use", () => {
  expect(damageTypeIds).toHaveLength(51);
  // BDS refuses these from applyDamage (poc/damage).
  for (const id of damageTypeIds) expect(["suffocation", "projectile"], id).not.toContain(damageType(id)!.cause);
  expect(damageType("magic")).toBe(damageType("minecraft:magic"));
  expect(damageType("my:magic")).toBeUndefined();
  expect(damageType("toString")).toBeUndefined();
});

it("lets generic_kill through the cooldown from Java 26.4 (#994)", () => {
  expect([undefined, 5023].map(changedJavaDamageTypes)).toEqual([{}, {}]);
  expect(changedJavaDamageTypes(5136)).toEqual({"minecraft:generic_kill": {...damageType("generic_kill"), bypassesCooldown: true}});
});

it("scales damage to players like Java (#962)", () => {
  expect((["peaceful", "easy", "normal", "hard"] as const).map(level => scaleDamage(6, level))).toEqual([0, 4, 6, 9]);
  expect(scaleDamage(1, "easy")).toBe(1);
});

it("undoes the scaling of Bedrock for types that Java does not scale (#1207)", () => {
  for (const level of ["easy", "normal", "hard"] as const) for (const amount of [0.5, 1, 2, 3, 6, 20]) {
    expect(scaleDamage(unscaleDamage(amount, level)!, level), `${level} ${amount}`).toBeCloseTo(amount, 9);
  }
  expect(unscaleDamage(6, "peaceful")).toBeUndefined();
});

it("names Java's type of the game's own damage", () => {
  expect(naturalDamageType("entityAttack", "player")).toBe("minecraft:player_attack");
  expect(naturalDamageType("entityAttack", "other")).toBe("minecraft:mob_attack");
  expect(naturalDamageType("projectile", "other", "minecraft:trident")).toBe("minecraft:trident");
  expect(naturalDamageType("projectile", "other", "minecraft:shulker_bullet")).toBe("minecraft:mob_projectile");
  expect(naturalDamageType("override")).toBeUndefined();
  for (const cause of ["fall", "magma", "suffocation", "void", "temperature"]) expect(damageTypeIds, cause).toContain(naturalDamageType(cause));
});
