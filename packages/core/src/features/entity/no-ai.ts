// Java's `NoAI`, which Bedrock reproduces on some mobs by setting `minecraft:movement` to 0 (#1179, #1295), and on others
// by putting them back every tick as well (#1306). docs/findings/04-Script-API/1295-noai-movement.md and
// 1306-noai-held-mobs.md have the measurements.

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
`));

/**
 * Java types whose `NoAI` the runtime reproduces. Left out are the enderman, which teleports away before it can be put back,
 * the creeper, which is gone once it swells, the piglin, which Bedrock turns into another mob after 300 ticks in the
 * overworld, and types that were not measured. Their warning stays.
 */
export const noAiTypes: ReadonlySet<string> = new Set([...walking, ...heldTypes]);

export const canStopType = (javaType: string): boolean => noAiTypes.has(javaType);
/** Whether the runtime puts a stopped mob of the type back every tick, so that it has to know what else moves it. */
export const isHeldType = (javaType: string): boolean => heldTypes.has(javaType);

/** Why the `NoAI` of an entity of a known type is not reproduced. */
export const noAiTypeRejection = (javaType: string): string =>
  `NoAI: Bedrock stops only some mobs; not ${javaType}`;
