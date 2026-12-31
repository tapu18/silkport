// Java's `NoAI`, which Bedrock reproduces on some mobs by setting `minecraft:movement` to 0 (#1179, #1295) and putting them
// back every tick (#1306). docs/findings/04-Script-API/1295-noai-movement.md and 1306-noai-held-mobs.md have the measurements.
// Without the latter, every type falls and is knocked back, and some leap at their prey or away from an enemy (#2041).

const types = (names: string): string[] => names.trim().split(/\s+/).map(id => `minecraft:${id}`);

/**
 * Java types whose `NoAI` the runtime reproduces. Left out are the enderman, which teleports away before it can be put back,
 * the creeper, which is gone once it swells, the piglin, which Bedrock turns into another mob after 300 ticks in the
 * overworld, and types that were not measured. Their warning stays.
 */
export const noAiTypes: ReadonlySet<string> = new Set(types(`
  allay armadillo bat bee blaze camel cat chicken copper_golem cow evoker fox frog ghast goat guardian horse iron_golem
  llama magma_cube panda pig polar_bear rabbit sheep shulker skeleton slime vindicator villager wandering_trader witch
  wolf zombie
`));

export const canStopType = (javaType: string): boolean => noAiTypes.has(javaType);

/** Why the `NoAI` of an entity of a known type is not reproduced. */
export const noAiTypeRejection = (javaType: string): string =>
  `NoAI: Bedrock stops only some mobs; not ${javaType}`;
