// Java's `NoAI`, which Bedrock reproduces on some mobs by setting `minecraft:movement` to 0 (#1179, #1295), and on others
// by putting them back every tick as well (#1306, #2042). docs/findings/04-Script-API/1295-noai-movement.md,
// 1306-noai-held-mobs.md and 2042-noai-more-mobs.md have the measurements.

const types = (names: string): string[] => names.trim().split(/\s+/).map(id => `minecraft:${id}`);

/** Each stayed within 0.05 blocks for 200 ticks on BDS once its movement was 0, while the same type without the flag walked. */
const walking = types(`
  armadillo cat chicken copper_golem cow fox horse pig polar_bear sheep villager wolf
`);
/**
 * Java types that fly, hop, swim, cast, shoot or are pulled about without their movement. The runtime also puts them back
 * where a command left them every tick, and takes away what they do to others.
 */
const heldTypes: ReadonlySet<string> = new Set(types(`
  allay bat bee blaze camel evoker frog ghast goat guardian iron_golem llama magma_cube panda rabbit shulker skeleton
  slime vindicator wandering_trader witch zombie
  bogged breeze camel_husk cave_spider creaking creeper donkey drowned elder_guardian enderman endermite happy_ghast hoglin
  husk mooshroom mule ocelot parched parrot phantom piglin piglin_brute pillager ravager silverfish skeleton_horse sniffer
  snow_golem spider stray strider trader_llama turtle vex wither_skeleton zoglin zombie_horse zombie_villager zombified_piglin
`));

/**
 * Java types whose `NoAI` the runtime reproduces. Left out are types that were not measured (#2148). Their warning stays.
 */
export const noAiTypes: ReadonlySet<string> = new Set([...walking, ...heldTypes]);

export const canStopType = (javaType: string): boolean => noAiTypes.has(javaType);
/** Whether the runtime puts a stopped mob of the type back every tick, so that it has to know what else moves it. */
export const isHeldType = (javaType: string): boolean => heldTypes.has(javaType);

/** Why the `NoAI` of an entity of a known type is not reproduced. */
export const noAiTypeRejection = (javaType: string): string =>
  `NoAI: Bedrock stops only some mobs; not ${javaType}`;
