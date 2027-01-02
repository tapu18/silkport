import { expect, it } from "vitest";
import { bundlesListOne, changedMobsKeepLittle, itemListsBecomeArrays, lowInteractionEyes, oldEyeHeights, potionRules, summonTeamOnlyLiving, teamLeaveCountsAll, versionRulesFor, windBurstRules } from "./version.ts";

it("knows the versions whose items turn number lists into arrays", () => {
  // 1.20.4, 1.20.5, 1.21.4 and 1.21.5 (scenarios/convert/item-number-lists-*, datapack/nbt-mixed-lists).
  expect([undefined, 3700, 3837, 4189, 4325].map(itemListsBecomeArrays)).toEqual([false, false, true, true, false]);
});

it("lists the count of a single item in a bundle before 26.1 (#1762)", () => {
  expect([undefined, 3700, 4785, 4786].map(bundlesListOne)).toEqual([false, true, true, false]);
});

it("counts everyone that team leave names up to 26.2 (#1976)", () => {
  // 1.20.6, 1.21.11, 26.1, 26.2 and 26.3 (scenarios/datapack/team-wildcard).
  expect([undefined, 3839, 4671, 4786, 4903, 5023].map(teamLeaveCountsAll)).toEqual([false, true, true, true, true, false]);
});

it("puts only living entities into the team of a summon up to 26.2 (#2164)", () => {
  // 1.20.6, 1.21.4, 1.21.11, 26.1, 26.2 and 26.3 (scenarios/datapack/summon-team).
  expect([undefined, 3839, 4189, 4671, 4786, 4903, 5023].map(summonTeamOnlyLiving)).toEqual([false, true, true, true, true, true, false]);
});

it("keeps the eyes of interactions at their feet up to 1.21.1 (#1738)", () => {
  // 1.20.4, 1.20.5, 1.21.1, 1.21.2 and 26.3.
  expect([undefined, 3700, 3837, 3955, 4080, 5023].map(lowInteractionEyes)).toEqual([false, true, true, true, false, false]);
});

it("keeps only the name of a mob that changes up to 1.21.1 (#2286)", () => {
  // 1.20.4, 1.21.1, 1.21.2, 1.21.3, 1.21.11 and 26.4.
  expect([undefined, 3700, 3955, 4080, 4082, 4671, 5136].map(changedMobsKeepLittle)).toEqual([false, true, true, false, false, false, false]);
});

it("knows the versions with other eye heights (#801)", () => {
  // 1.20.4, 1.21.11, 26.1, 26.2 and 26.3.
  expect([undefined, 3700, 4671, 4786, 4903, 5023].map(oldEyeHeights)).toEqual([undefined, "1.21.11", "1.21.11", "26.1", undefined, undefined]);
});

it("knows how each version spreads thrown potions (#1790)", () => {
  // 1.20.4, 1.21.1, 1.21.2, 1.21.4, 1.21.5, 1.21.6, 26.2 and 26.3.
  const moved = {impact: "hit", distance: "feet", cloudScale: 1, cloud: "hit"}, old = {...moved, impact: "start"}, clouds = {...moved, cloudScale: 0.25}, boxes = {...clouds, distance: "box"};
  expect([3700, 3955, 4080, 4189, 4325, 4435, 4903, 5023, undefined].map(potionRules)).toEqual([old, old, moved, moved, clouds, boxes, boxes, undefined, undefined]);
});

it("knows how each version pushes by wind bursts (#1747, #2116)", () => {
  // 1.20.4, 1.20.5, 1.20.6, 1.21, 1.21.1, 1.21.2, 1.21.4, 1.21.5, 1.21.6 and 26.3.
  const far = {origin: "start", power: [3, 4], scale: 1, breeze: [3, 4], struck: "start", fromShooter: true}, near = {...far, power: [1.2, 1.2], scale: 1.1, breeze: [3, 3]};
  const off = {origin: "hit", power: [1.2, 1.2], scale: 1.22, breeze: [3, 3], struck: "start"}, wide = {...off, struck: "wide", spares: true};
  expect([3700, 3837, 3839, 3953, 3955, 4080, 4189, 4325, 4435, 5023, undefined].map(windBurstRules)).toEqual([far, near, near, off, off, wide, wide, wide, undefined, undefined, undefined]);
});

it("gathers only the rules that differ from the newest version (#2004)", () => {
  expect(versionRulesFor(undefined)).toEqual({});
  expect(versionRulesFor(5136)).toEqual({});
  expect(versionRulesFor(5023)).toEqual({uncountedWaterPlants: true, oldArrayFractions: true});
  expect(versionRulesFor(4903)).toEqual({
    teamLeaveCountsAll: true, summonTeamOnlyLiving: true, uncountedWaterPlants: true, oldArrayFractions: true, potionRules: {impact: "hit", distance: "box", cloudScale: 0.25, cloud: "hit"}, signRules: {json: false, gated: false, compact: false},
  });
  expect(Object.keys(versionRulesFor(3839))).toEqual([
    "itemListArrays", "bundlesListOne", "teamLeaveCountsAll", "summonTeamOnlyLiving", "uncountedWaterPlants", "oldArrayFractions", "lowInteractionEyes", "singleBoatType", "locksByName", "changedMobsKeepLittle", "oldEyeHeights", "potionRules", "windBurstRules", "signRules",
  ]);
});
