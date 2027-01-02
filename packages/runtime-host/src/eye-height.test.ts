import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@minecraft/server", () => ({
  system: {currentTick: 0, runTimeout: () => {}}, TextPrimitive: class {},
  world: {
    getDynamicPropertyIds: () => [], getDynamicProperty: () => undefined,
    beforeEvents: {entityHurt: {subscribe: () => {}}},
    afterEvents: {entityHitEntity: {subscribe: () => {}}, entityRemove: {subscribe: () => {}}},
  },
}));
import type { Entity } from "@minecraft/server";
import { versionRulesFor } from "@je2be/core";
import { bedrockBodyType, bedrockEntityType, isWoodenBoat } from "@je2be/core/host";
import { javaEyeHeight } from "./eye-height.ts";
import { setVersionRules } from "./version-rules.ts";

const poc = (file: string) => JSON.parse(readFileSync(new URL(`../../../poc/eye-height/${file}`, import.meta.url), "utf8"));
let next = 0;
function entity(typeId: string, {baby = false, head, variant, ...rest}: {baby?: boolean; head?: number; variant?: number} & Record<string, unknown> = {}): Entity {
  return {
    id: `e${next++}`, typeId, location: {x: 0, y: -60, z: 0}, isSleeping: false, getDynamicProperty: () => undefined, getProperty: () => undefined,
    getHeadLocation: () => ({x: 0, y: -60 + (head ?? NaN), z: 0}),
    getComponent: (id: string) => id === "minecraft:is_baby" && baby ? {} : id === "minecraft:variant" && variant !== undefined ? {value: variant} : undefined, ...rest,
  } as unknown as Entity;
}
beforeEach(() => setVersionRules({}));

const dataVersions = {"1.20.4": 3700, "1.20.6": 3839, "1.21.1": 3955, "1.21.4": 4189, "1.21.11": 4671, "26.1": 4786, "26.2": 4903, "26.3": 5023, "26.4.1": 5141};
it.each(Object.entries(dataVersions))("has the eye heights that Java %s recorded (#801)", (version, dataVersion) => {
  setVersionRules(versionRulesFor(dataVersion));
  const {heights} = poc(`java-${version}.json`) as {heights: Record<string, Record<string, number>>};
  const sized = ["slime", "magma_cube", "sulfur_cube", "pufferfish", "interaction"].map(id => `minecraft:${id}`);
  let compared = 0;
  for (const [type, states] of Object.entries(heights)) {
    const bedrock = bedrockEntityType(type);
    if (!bedrock || sized.includes(type)) continue;
    compared++;
    expect(javaEyeHeight(entity(bedrock.includes(":") ? bedrock : `minecraft:${bedrock}`)), type).toBe(Math.fround(states.adult ?? states.item!));
    if (states.baby !== undefined) expect(javaEyeHeight(entity(`minecraft:${bedrock}`, {baby: true})), `baby ${type}`).toBe(Math.fround(states.baby));
  }
  expect(compared).toBeGreaterThan(80);
});

it("has the recorded eye height for the boats of every wood (#879)", () => {
  const {heights} = poc("java-26.3.json") as {heights: Record<string, {adult: number}>};
  const boats = Object.keys(heights).filter(isWoodenBoat);
  expect(boats).toHaveLength(22);
  for (const type of boats) expect(javaEyeHeight(entity(`minecraft:${bedrockBodyType(type)}`), type), type).toBe(Math.fround(heights[type]!.adult));
});

it("follows the size of cubes and pufferfish", () => {
  const {heights} = poc("java-26.3.json");
  // Java counts the sizes from 0.
  for (const type of ["slime", "magma_cube", "sulfur_cube"]) for (const size of [1, 2, 4]) {
    expect(javaEyeHeight(entity(`minecraft:${type}`, {variant: size}))).toBeCloseTo(heights[`minecraft:${type}`][size === 1 ? "adult" : `size${size - 1}`], 6);
  }
  const {adult, puff1, puff2} = heights["minecraft:pufferfish"];
  expect([0, 1, 2].map(variant => javaEyeHeight(entity("minecraft:pufferfish", {variant})))).toEqual([adult, puff1, puff2].map(Math.fround));
});

it("takes the pose of a player from Bedrock's head", () => {
  const java = poc("java-player.json"), bedrock = poc("bedrock-player.json");
  for (const pose of ["standing", "sneaking", "crawling"]) expect(javaEyeHeight(entity("minecraft:player", {head: bedrock[pose].head})), pose).toBe(Math.fround(java[pose]));
  expect(javaEyeHeight(entity("minecraft:player", {head: 1.52, isSleeping: true}))).toBe(Math.fround(java.sleeping));
});

it("falls back to the head of a mob, or 85% of the height of another entity", () => {
  expect(javaEyeHeight(entity("custom:mob", {head: 1.5, getComponent: (id: string) => id === "minecraft:health" ? {} : undefined}))).toBe(1.5);
  expect(javaEyeHeight(entity("custom:thing", {getAABB: () => ({center: {x: 0, y: -59, z: 0}, extent: {x: 1, y: 1, z: 1}})}))).toBeCloseTo(1.7, 10);
});
