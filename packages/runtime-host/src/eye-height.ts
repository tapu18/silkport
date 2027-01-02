import { bedrockBodyType, isWoodenBoat, javaEntityType, mannequinPoseProperty, type OldEyeHeights } from "@je2be/core/host";
import type { Entity } from "@minecraft/server";
import { interactionEyeHeight } from "./interaction.ts";
import { isBaby } from "./mob-age.ts";
import { versionRules } from "./version-rules.ts";

// How far above its feet Java has the eyes of an entity (#801). Bedrock's head locations differ for most types.

type Heights = Readonly<Record<string, readonly [adult: number, baby?: number]>>;

/** Java 26.2 and later. Recorded in poc/eye-height/java-26.3.json and java-26.4.1.json. */
const heights: Heights = {
  allay: [0.36], area_effect_cloud: [0.425], armadillo: [0.26, 0.21875], armor_stand: [1.7775], arrow: [0.13], axolotl: [0.2751, 0.09375],
  bat: [0.45], bee: [0.3, 0.15], blaze: [1.53], block_display: [0], boat: [0.5625], bogged: [1.74], breeze: [1.3452], breeze_wind_charge: [0],
  camel: [2.275, 1.38], camel_husk: [2.275], cat: [0.35, 0.34375], cave_spider: [0.45], chest_boat: [0.5625], chest_minecart: [0.595],
  chicken: [0.644, 0.28125], cod: [0.195], command_block_minecart: [0.595], copper_golem: [0.8125], cow: [1.3, 0.69], creaking: [2.3],
  creeper: [1.445], cushion: [0.2125], dolphin: [0.3, 0.09375], donkey: [1.425, 0.7125], dragon_fireball: [0.85], drowned: [1.74, 0.775],
  egg: [0.2125], elder_guardian: [0.99875], end_crystal: [1.7], ender_pearl: [0.2125], enderman: [2.55], endermite: [0.13], evoker: [1.6575],
  evoker_fangs: [0.68], experience_bottle: [0.2125], experience_orb: [0.425], eye_of_ender: [0.2125], falling_block: [0.833], fireball: [0.85],
  firework_rocket: [0.2125], fox: [0.4, 0.34375], frog: [0.425], frostbite: [1.74, 0.775], ghast: [2.6], glow_item_frame: [0], glow_squid: [0.4, 0.37],
  goat: [1.105, 0.59375], guardian: [0.425], happy_ghast: [2.6, 0.46875], hoglin: [1.19, 0.625], hopper_minecart: [0.595], horse: [1.52, 1.064],
  husk: [1.74, 0.825], ice_ball: [0.2125], iron_golem: [2.295], item: [0.2125], item_display: [0], item_frame: [0], leash_knot: [0.0625], lingering_potion: [0.2125],
  llama: [1.7765, 0.88825], llama_spit: [0.2125], marker: [0], minecart: [0.595], mooshroom: [1.3, 0.69], mule: [1.52, 0.76],
  nautilus: [0.2751, 0.13755], ocelot: [0.595, 0.34375], ominous_item_spawner: [0.2125], painting: [0.425], panda: [1.0625, 0.28125],
  parched: [1.74], parrot: [0.54], phantom: [0.175], pig: [0.765, 0.40625], piglin: [1.79, 0.78], piglin_brute: [1.79], pillager: [1.6575],
  polar_bear: [1.19, 0.34375], rabbit: [0.59, 0.39], ravager: [1.87], salmon: [0.26], sheep: [1.235, 0.65625], shulker: [0.5],
  shulker_bullet: [0.265625], silverfish: [0.13], skeleton: [1.74], skeleton_horse: [1.52, 1.064], small_fireball: [0.265625],
  sniffer: [1.05, 0.525], snow_golem: [1.7], snowball: [0.2125], spider: [0.65], splash_potion: [0.2125], squid: [0.4, 0.37], stray: [1.74],
  strider: [1.445, 0.4375], tadpole: [0.195], text_display: [0], tnt: [0.15], tnt_minecart: [0.595], trader_llama: [1.7765, 0.88825],
  trident: [0.13], tropical_fish: [0.26], turtle: [0.34, 0.102], vex: [0.51875], villager: [1.62, 0.63], vindicator: [1.6575],
  wandering_trader: [1.62], warden: [2.465], wind_charge: [0], witch: [1.62], wither: [2.975], wither_skeleton: [2.1], wither_skull: [0.265625],
  wolf: [0.68, 0.34375], zoglin: [1.19, 0.625], zombie: [1.74, 0.775], zombie_horse: [1.52, 1.064], zombie_nautilus: [0.2751],
  zombie_villager: [1.74, 0.67], zombified_piglin: [1.79, 0.78],
};
/** Java 26.1, where it differs from 26.2. */
const heights261: Heights = {
  armadillo: [0.26, 0.156], axolotl: [0.2751, 0.2], camel: [2.275, 1.365], cat: [0.35, 0.175], chicken: [0.644, 0.28], cow: [1.3, 0.665],
  dolphin: [0.3, 0.195], fox: [0.4, 0.2975], goat: [1.105, 0.60775], happy_ghast: [2.6, 0.6175], hoglin: [1.19, 0.595], mooshroom: [1.3, 0.665],
  ocelot: [0.595, 0.2975], panda: [1.0625, 0.53125], pig: [0.765, 0.3825], polar_bear: [1.19, 0.595], sheep: [1.235, 0.6175],
  strider: [1.445, 0.7225], wolf: [0.68, 0.34], zoglin: [1.19, 0.595],
};
/** Java 1.20.4 to 1.21.11, where it differs from 26.1. */
const heights12111: Heights = {
  axolotl: [0.2751, 0.13755], camel: [2.275, 1.02375], camel_husk: [2.275, 1.02375], chicken: [0.644, 0.2975], drowned: [1.74, 0.93],
  glow_squid: [0.4, 0.2], goat: [1.105, 0.5525], horse: [1.52, 0.76], husk: [1.74, 0.93], piglin: [1.79, 0.97], rabbit: [0.425, 0.2125],
  skeleton_horse: [1.52, 0.76], squid: [0.4, 0.2], villager: [1.62, 0.81], zombie: [1.74, 0.93], zombie_horse: [1.52, 0.76],
  zombie_villager: [1.74, 0.93], zombified_piglin: [1.79, 0.97],
};
const oldHeights: Record<OldEyeHeights, Heights> = {"26.1": {...heights, ...heights261}, "1.21.11": {...heights, ...heights261, ...heights12111}};
/** The heights of the Java version that the converted world comes from. */
const worldHeights = (): Heights => versionRules.oldEyeHeights ? oldHeights[versionRules.oldEyeHeights] : heights;

const headHeight = (entity: Entity): number => entity.getHeadLocation().y - entity.location.y;
const variant = (entity: Entity): number | undefined => entity.getComponent("minecraft:variant")?.value;

/**
 * Bedrock's head of a player was 0.1 below Java's eyes in each pose measured: 1.52, 1.17 and 0.3, against 1.62, 1.27 and
 * 0.4. Take the pose from it rather than add 0.1, because only simulated players were measured.
 */
function playerEyeHeight(player: Entity): number {
  if (player.isSleeping) return 0.2;
  const head = headHeight(player);
  return head > 1.4 ? 1.62 : head > 0.8 ? 1.27 : 0.4;
}

/** Types whose size varies. Bedrock's variant of the cubes is Java's size, counted from 1. */
const sized: Readonly<Record<string, (entity: Entity) => number>> = {
  player: playerEyeHeight,
  slime: entity => 0.325 * (variant(entity) ?? 4),
  magma_cube: entity => 0.325 * (variant(entity) ?? 4),
  sulfur_cube: entity => 0.175 * (variant(entity) ?? 2),
  pufferfish: entity => [0.2275, 0.3185, 0.455][variant(entity) ?? 0] ?? 0.2275,
  mannequin: entity => (entity.getProperty(mannequinPoseProperty) === "crouching" ? 1.27 : 1.62) * (entity.getComponent("minecraft:scale")?.value ?? 1),
};

/** For a type nobody measured: the head of a mob, and 85% of the height of anything else, which is Java's default. */
function otherEyeHeight(entity: Entity): number {
  if (entity.getComponent("minecraft:health")) return headHeight(entity);
  const {center, extent} = entity.getAABB();
  return center.y - extent.y + extent.y * 2 * 0.85 - entity.location.y;
}

/** `type` is the Java type of the entity. */
export function javaEyeHeight(entity: Entity, type: string = javaEntityType(entity.typeId)): number {
  if (type === "minecraft:interaction") return interactionEyeHeight(entity);
  // Boats of every wood have the same height (#879).
  const name = isWoodenBoat(type) ? bedrockBodyType(type)! : type.replace("minecraft:", ""), size = sized[name];
  if (size) return Math.fround(size(entity));
  const known = worldHeights()[name];
  if (!known) return otherEyeHeight(entity);
  const [adult, baby] = known;
  return Math.fround(baby !== undefined && isBaby(entity) ? baby : adult);
}
