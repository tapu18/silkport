import { expect, it } from "vitest";
import { parseSnbt } from "../../command/snbt.ts";
import type { NbtCompound } from "../../nbt/nbt.ts";
import type { Position } from "../../runtime/context.ts";
import { instantHealth, legacyPotionContents, newestPotionRules, potionEffects, sharedDuration, splashShare, type PotionRules } from "./potion.ts";

// The expected numbers are Java's (docs/findings/04-Script-API/1790-custom-potions.md).
const old: PotionRules = {impact: "start", distance: "feet", cloudScale: 1, cloud: "hit"};
const villager = (x: number): {position: Position; boundingBox: {min: Position; max: Position}} => ({position: [x, 0, 0], boundingBox: {min: [x - 0.3, 0, -0.3], max: [x + 0.3, 1.95, 0.3]}});

it("weakens a splash with the distance of the Java version", () => {
  const share = (rules: PotionRules, x: number, direct = false) => splashShare(rules, [0, 0, 0], villager(x), direct);
  expect([1, 3].map(x => sharedDuration(100000, share(old, x)))).toEqual([75000, 25000]);
  expect([1, 3].map(x => sharedDuration(100000, share(newestPotionRules, x)))).toEqual([85625, 35625]);
  expect([share(old, 3, true), share(old, 4.5), share(newestPotionRules, 4.5, true)]).toEqual([1, 0, 0]);
});

it("computes instant effects with 32-bit integers", () => {
  const health = (type: string, amplifier: number, undead = false, share = 1) => instantHealth({type, amplifier, duration: 1, showParticles: true}, undead, share);
  expect([28, 29, 30, 31].map(amplifier => health("instant_damage", amplifier))).toEqual([-1610612736, -0, -0, -0]);
  expect([0, 28, 29, 30].map(amplifier => health("instant_health", amplifier))).toEqual([4, 1073741824, -2147483647, 0]);
  expect([health("instant_damage", 0, true), health("instant_health", 0, true), health("instant_damage", 0, false, 0.75)]).toEqual([4, -6, -5]);
  expect(health("speed", 0)).toBeUndefined();
});

it("keeps an infinite duration, and drops other negative ones", () => {
  expect([[-1, 0.5], [-5, 1], [30, 0.75]].map(([duration, share]) => sharedDuration(duration!, share!))).toEqual([-1, 0, 23]);
});

it("reads the effects of a tag, with a negative amplifier as each version does", () => {
  const effects = "[{id:'slowness',amplifier:-1b,duration:9},{id:'glowing'}]";
  expect(potionEffects(parseSnbt(effects))).toEqual({effects: [{type: "slowness", amplifier: 255, duration: 9, showParticles: true}], missing: ["minecraft:glowing"]});
  expect(legacyPotionContents(parseSnbt(`{Potion:'water',CustomPotionColor:3,custom_potion_effects:${effects}}`) as NbtCompound))
    .toEqual(parseSnbt("{potion:'minecraft:water',custom_color:3,custom_effects:[{id:'slowness',duration:9},{id:'glowing'}]}"));
  expect(legacyPotionContents(parseSnbt("{Potion:3}") as NbtCompound)).toBeUndefined();
});
