// #801: how far above its feet `getHeadLocation` puts the head of each entity.
import { system, world, type Entity } from "@minecraft/server";

declare const TYPES: string[];

const dim = () => world.getDimension("overworld");
const at = { x: 8.5, y: 100, z: 8.5 };
const variant = (entity: Entity) => entity.getComponent("minecraft:variant")?.value;
const height = (entity: Entity) => Number((entity.getHeadLocation().y - entity.location.y).toFixed(4));
const baby = (entity: Entity) => !!(entity.getComponent("minecraft:is_baby") ?? entity.getComponent("minecraft:ageable"));

function spawned(type: string, spawnEvent?: string) {
  let entity: Entity | undefined;
  try {
    entity = dim().spawnEntity(`minecraft:${type}` as "minecraft:pig", at, spawnEvent ? { spawnEvent } : {});
    return { baby: baby(entity), head: /slime|_cube|puffer|salmon/.test(type) ? `${height(entity)} variant=${variant(entity)}` : height(entity) };
  } catch (error) { return { error: String(error) }; } finally { try { entity?.remove(); } catch { /* gone */ } }
}

/** One of each: spawn events choose the baby at random. */
function measure(type: string) {
  const row: Record<string, unknown> = { type };
  for (const event of [undefined, undefined, undefined, undefined, undefined, undefined, "minecraft:entity_born", "minecraft:as_baby"]) {
    const result = spawned(type, event);
    if ("error" in result) { row.error ??= result.error; continue; }
    const key = result.baby ? "baby" : "adult", seen = (row[key] ??= []) as unknown[];
    if (!seen.includes(result.head)) seen.push(result.head);
  }
  if (row.adult || row.baby) delete row.error;
  console.log(`EYE_ROW ${JSON.stringify(row)}`);
}

system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
  if (id !== "probe:eyes") return;
  (async () => { for (const type of TYPES) { measure(type); await system.waitTicks(1); } })()
    .then(() => console.log("EYE_DONE"), error => console.log(`EYE_ERROR ${error} ${error?.stack}`));
});
