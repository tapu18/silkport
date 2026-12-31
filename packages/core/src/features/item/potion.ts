import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import type { Position } from "../../runtime/context.ts";
import { bedrockEffect } from "../effect/ids.ts";

// Potions with effects of their own (#1790). Bedrock's stacks hold only a potion type, so the runtime keeps the Java component on
// the stack and gives the effects itself. Measured in docs/findings/04-Script-API/1790-custom-potions.md.

export const potionContentsKey = "minecraft:potion_contents";
const potions = new Set(["minecraft:potion", "minecraft:splash_potion", "minecraft:lingering_potion"]);
export const isPotion = (id: string): boolean => potions.has(id);

export interface PotionEffect { type: string; amplifier: number; duration: number; showParticles: boolean }

const namespaced = (id: string) => id.includes(":") ? id : "minecraft:" + id;
const numeric = (tag: NbtTag | undefined): number | undefined => typeof tag?.value === "number" ? tag.value : undefined;
const field = (tag: NbtTag, key: string): NbtTag | undefined => tag.type === "compound" ? tag.value.get(key) : undefined;

/** The effects of a `custom_effects` list, and the IDs of those that Bedrock does not have. */
export function potionEffects(list: NbtTag | undefined): {effects: PotionEffect[]; missing: string[]} {
  const effects: PotionEffect[] = [], missing: string[] = [];
  for (const entry of list?.type === "list" ? list.value : []) {
    const id = field(entry, "id"), type = id?.type === "string" ? bedrockEffect(namespaced(id.value)) : undefined;
    if (!type) { missing.push(id?.type === "string" ? namespaced(id.value) : "(id なし)"); continue; }
    // Java reads the amplifier as an unsigned byte.
    effects.push({type, amplifier: (numeric(field(entry, "amplifier")) ?? 0) & 255, duration: Math.trunc(numeric(field(entry, "duration")) ?? 0),
      showParticles: numeric(field(entry, "show_particles")) !== 0});
  }
  return {effects, missing};
}

const javaPotions = new Set(["water", "mundane", "thick", "awkward", "wind_charged", "weaving", "oozing", "infested",
  ...["night_vision", "invisibility", "leaping", "fire_resistance", "swiftness", "slowness", "turtle_master", "water_breathing", "poison",
    "regeneration", "strength", "weakness", "slow_falling"].flatMap(name => [name, "long_" + name]),
  "healing", "harming", ...["leaping", "swiftness", "slowness", "turtle_master", "healing", "harming", "poison", "regeneration", "strength"].map(name => "strong_" + name)]);
/** The Bedrock potion type of a Java potion ID. Bedrock has no potion of luck. */
export function bedrockPotion(java: string): string | undefined {
  const name = namespaced(java).replace(/^minecraft:/, "");
  return javaPotions.has(name) ? "minecraft:" + name.replace("night_vision", "nightvision") : undefined;
}

/** What Bedrock makes of `potion_contents`. Undefined for a value that Java does not read. */
export function readPotion(value: NbtTag): {potion?: string; custom: NbtTag | undefined; looks: string[]; missing: string[]} | undefined {
  // The short form names only the potion.
  const base = value.type === "string" ? value : field(value, "potion"), custom = field(value, "custom_effects");
  if (value.type !== "string" && value.type !== "compound" || base && base.type !== "string") return;
  if (custom && (custom.type !== "list" || custom.value.some(entry => field(entry, "id")?.type !== "string"))) return;
  const potion = base && bedrockPotion(base.value), {missing} = potionEffects(custom);
  if (base && !potion) missing.unshift(namespaced(base.value));
  return {...(potion && {potion}), custom, missing, looks: ["custom_color", "custom_name"].filter(key => field(value, key))};
}

export const legacyPotionKeys = ["Potion", "CustomPotionColor", "custom_potion_effects"] as const;
/**
 * `potion_contents` for the tag of Java 1.20.2 to 1.20.4. Undefined for a tag without a potion, or with a value of another type.
 * Those versions read a negative amplifier as 0, and later ones as 128 and more.
 */
export function legacyPotionContents(tag: NbtCompound): NbtCompound | undefined {
  const contents = nbt.compound({}), [potion, color, effects] = legacyPotionKeys.map(key => tag.value.get(key));
  if (potion) {
    if (potion.type !== "string") return;
    contents.value.set("potion", nbt.string(namespaced(potion.value)));
  }
  if (color) {
    if (typeof color.value !== "number") return;
    contents.value.set("custom_color", nbt.int(Math.trunc(color.value)));
  }
  if (effects) {
    if (effects.type !== "list" || effects.value.some(entry => field(entry, "id")?.type !== "string")) return;
    contents.value.set("custom_effects", nbt.list("compound", (effects.value as NbtCompound[]).map(entry => {
      const amplifier = numeric(entry.value.get("amplifier"));
      return amplifier !== undefined && amplifier < 0 ? nbt.compound(Object.fromEntries([...entry.value].filter(([key]) => key !== "amplifier"))) : entry;
    })));
  }
  return contents.value.size ? contents : undefined;
}

/** How a Java version spreads the effects of a broken potion. The newest rules are the default. */
export interface PotionRules {
  /** Where the potion breaks: at its place before the last tick of its flight, or at the point of the hit. */
  impact: "start" | "hit";
  /** Between the feet of the target and the potion, or between their boxes. */
  distance: "feet" | "box";
  /** What a cloud leaves of the duration of custom effects. */
  cloudScale: number;
  /** Where the cloud of a potion that hit an entity appears: at the point of the hit, or at the feet of the entity (#1213). */
  cloud: "hit" | "feet";
}
export const newestPotionRules: PotionRules = {impact: "hit", distance: "box", cloudScale: 0.25, cloud: "feet"};

const LENGTH = 4, HEIGHT = 2, HALF = 0.125;
/** The share of the effects of a splash potion at `at` that reaches an entity: 1 for one that it hit, down to 0 at 4 blocks. */
export function splashShare(rules: PotionRules, [x, y, z]: Position, {position, boundingBox: {min, max}}: {position: Position; boundingBox: {min: Position; max: Position}}, direct: boolean): number {
  const low = [x - HALF, y, z - HALF], high = [x + HALF, y + 2 * HALF, z + HALF], reach = [LENGTH, HEIGHT, LENGTH];
  if (reach.some((by, axis) => min[axis]! >= high[axis]! + by || max[axis]! <= low[axis]! - by)) return 0;
  if (direct) return 1;
  const away = rules.distance === "feet" ? [x - position[0], y - position[1], z - position[2]]
    : low.map((from, axis) => Math.max(0, min[axis]! - high[axis]!, from - max[axis]!));
  return Math.max(0, 1 - Math.hypot(...away) / LENGTH);
}

/** Health that an instant effect gives, negative for damage. Undefined for other effects. Java computes with 32-bit integers. */
export function instantHealth({type, amplifier}: PotionEffect, undead: boolean, share: number): number | undefined {
  if (type !== "instant_damage" && type !== "instant_health") return;
  const heals = (type === "instant_health") !== undead;
  const amount = Math.trunc(share * ((heals ? 4 : 6) << amplifier) + 0.5);
  // Negative damage does nothing, but negative healing takes health.
  return heals ? amount : -Math.max(0, amount);
}

/** Ticks of an effect with a share of its duration. -1 stays infinite, and other values below 1 give nothing. */
export const sharedDuration = (duration: number, share: number): number => duration === -1 ? -1 : Math.max(0, Math.trunc(share * duration + 0.5));
/** A splash gives no effect of 20 ticks or less. */
export const SPLASH_MINIMUM = 21;
