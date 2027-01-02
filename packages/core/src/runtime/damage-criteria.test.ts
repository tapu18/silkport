import { expect, it } from "vitest";
import { damageCounts, protectionFactor, resistedLoss, type DamageDone } from "./damage-criteria.ts";
import { eventCriterion, isSupportedCriterion } from "./scores.ts";

const counts = (done: Partial<DamageDone>) => Object.fromEntries(damageCounts({damage: 0, lost: done.damage ?? 0, resisted: 0, ...done}).map(([holder, criterion, amount]) => [`${holder} ${criterion.split(".").at(-1)}`, amount]));

it("accepts the six damage criteria, but not what a shield blocks (#2182)", () => {
  expect(eventCriterion("custom:damage_taken")).toBe("minecraft.custom:minecraft.damage_taken");
  expect(isSupportedCriterion("minecraft.custom:minecraft.damage_dealt_resisted")).toBe(true);
  expect(isSupportedCriterion("minecraft.custom:minecraft.damage_blocked_by_shield")).toBe(false);
  expect(["custom:damage_resisted", "minecraft.custom:minecraft.damage_dealt_resisted", "minecraft.custom:minecraft.damage_taken"].map(name => resistedLoss(name) !== undefined)).toEqual([true, true, false]);
});

it("counts tenths of the damage as Java rounds its floats (#2182)", () => {
  expect(counts({victim: "A", damage: 1.26})).toEqual({"A damage_taken": 13});
  // The health left of 20 is a float too, so the loss is not exactly the damage.
  expect(counts({victim: "A", damage: Math.fround(0.35), lost: 20 - Math.fround(20 - 0.35)})).toEqual({"A damage_taken": 4});
  expect(counts({victim: "A", damage: 0.04})).toEqual({});
  expect(counts({victim: "A", damage: 3.5e38})).toEqual({});
});

it("gives a hurt player's damage to the player, and a mob's to the attacker (#2182)", () => {
  const hit = {attacker: "B", damage: 6, lost: 2, resisted: 4};
  expect(counts({victim: "A", ...hit})).toEqual({"A damage_resisted": 40, "A damage_absorbed": 40, "A damage_taken": 20});
  expect(counts(hit)).toEqual({"B damage_dealt_resisted": 40, "B damage_dealt_absorbed": 40});
  expect(counts({...hit, attacker: undefined})).toEqual({});
  // Only an attack counts as dealt, and no more than the health there was.
  expect(counts({attacker: "B", damage: 7, meleeFrom: 0.5})).toEqual({"B damage_dealt": 5});
  expect(counts({victim: "A", attacker: "B", damage: 1, meleeFrom: 20})).toEqual({"A damage_taken": 10, "B damage_dealt": 10});
});

it("knows what protection leaves for each cause (#2182)", () => {
  const four = (id: string, level: number) => Array.from({length: 4}, () => [id, level] as const);
  expect(protectionFactor("entityAttack", four("protection", 2))).toBeCloseTo(0.68);
  expect(protectionFactor("lava", four("minecraft:fire_protection", 4))).toBeCloseTo(0.2);
  expect(protectionFactor("magic", four("fire_protection", 4))).toBe(1);
  expect(protectionFactor("fall", [["feather_falling", 4]])).toBeCloseTo(0.52);
  expect(protectionFactor("sonicBoom", four("protection", 4))).toBe(1);
});
