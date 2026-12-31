// Java's `NoAI`, which Bedrock reproduces on some mobs by setting `minecraft:movement` to 0 (#1179, #1295) and putting them
// back every tick (#1306). docs/findings/04-Script-API/1295-noai-movement.md, 1306-noai-held-mobs.md and 2042-noai-more-mobs.md
// have the measurements.
// Without the latter, every type falls and is knocked back, and some leap at their prey or away from an enemy (#2041).

const types = (names: string): string[] => names.trim().split(/\s+/).map(id => `minecraft:${id}`);

/**
 * Java types whose `NoAI` the runtime reproduces. Left out are types that were not measured (#2148). Their warning stays.
 */
export const noAiTypes: ReadonlySet<string> = new Set(types(`
  allay armadillo bat bee blaze bogged breeze camel camel_husk cat cave_spider chicken copper_golem cow creaking creeper
  donkey drowned elder_guardian enderman endermite evoker fox frog ghast goat guardian happy_ghast hoglin horse husk
  iron_golem llama magma_cube mooshroom mule ocelot panda parched parrot phantom pig piglin piglin_brute pillager
  polar_bear rabbit ravager sheep shulker silverfish skeleton skeleton_horse slime sniffer snow_golem spider stray
  strider trader_llama turtle vex villager vindicator wandering_trader witch wither_skeleton wolf zoglin zombie
  zombie_horse zombie_villager zombified_piglin
`));

export const canStopType = (javaType: string): boolean => noAiTypes.has(javaType);

/** Why the `NoAI` of an entity of a known type is not reproduced. */
export const noAiTypeRejection = (javaType: string): string =>
  `NoAI: Bedrock stops only some mobs; not ${javaType}`;
