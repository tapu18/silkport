import { EntityInitializationCause, system, world, type Entity } from "@minecraft/server";
import { attempt } from "./host-result.ts";
import { spawnOrderKey } from "./spawn-order.ts";

// What a mob turned into, and the parts of a slime or cube, are new entities without anything of the old one, on Bedrock also
// without its tags and dynamic properties (#2256, #2286). Java hands over some of its state.

/** Gives the new entity what the old one had. */
export type Bequest = (to: Entity) => void;
const sources: ((from: Entity) => Bequest | undefined)[] = [];
/** `read` runs while the old entity is still there, and gives nothing when there is nothing to hand over. */
export function bequeath(read: (from: Entity) => Bequest | undefined): void { sources.push(read); }

interface Left {typeId: string; dimension: string; location: Entity["location"]; bequests: Bequest[]}
/** Entities that left in the tick `leftAt`. What one of them turned into appears in the same tick, without any link to it. */
const left: Left[] = [];
let leftAt = -1;
/** These are removed often, or appear where a mob died, and never belong to a change. */
const constant = new Set(["minecraft:player", "minecraft:item", "minecraft:xp_orb", "minecraft:armor_stand", "minecraft:arrow"]);
const changes = (typeId: string): boolean => !constant.has(typeId) && !typeId.startsWith("je2be:");
function remember(entity: Entity): void {
  const {typeId} = entity;
  if (!changes(typeId)) return;
  const bequests = sources.flatMap(read => {
    const bequest = attempt(() => read(entity));
    return bequest.ok && bequest.value ? [bequest.value] : [];
  });
  if (!bequests.length) return;
  if (leftAt !== system.currentTick) left.length = 0;
  leftAt = system.currentTick;
  left.push({typeId, dimension: entity.dimension.id, location: entity.location, bequests});
}

const splitting = new Set(["minecraft:slime", "minecraft:magma_cube", "minecraft:sulfur_cube"]);
/** Whether the mob leaves parts of its own kind behind when it dies. */
export const splits = (typeId: string): boolean => splitting.has(typeId);
/** Bedrock puts the new mob exactly where the old one was. It moves the parts of a slime out of blocks, up to 3 blocks away. */
const reachOf = (part: boolean): number => part ? 4 : 0.01;
/** The nearest entity that the new one can come from. */
function originOf({typeId, dimension, location: {x, y, z}}: Entity, part: boolean): Left | undefined {
  let nearest: Left | undefined, reach = reachOf(part);
  for (const from of left) {
    const {location: at} = from, distance = Math.max(Math.abs(at.x - x), Math.abs(at.y - y), Math.abs(at.z - z));
    if (distance > reach || from.dimension !== dimension.id || part !== (typeId === from.typeId)) continue;
    nearest = from;
    reach = distance;
  }
  return nearest;
}
function handOver({bequests}: Left, to: Entity): void {
  for (const bequest of bequests) {
    const result = attempt(() => bequest(to));
    if (!result.ok) console.warn(`[je2be] could not hand over the state of a mob that changed: ${result.error.message}`);
  }
}

/** The newest entity whose spawn event has come. The event comes only after the functions of the tick that first sees the entity. */
let announced: readonly [number, number] | undefined;
const newer = ([start, count]: readonly [number, number], than: readonly [number, number]): boolean => start > than[0] || start === than[0] && count > than[1];
/** Entities that took over before their event. */
const settled = new Set<string>();
/** Runs before the commands of a tick, so that none of them sees a new mob without its state. */
export function settleSuccessors(): void {
  settled.clear();
  if (!left.length || leftAt !== system.currentTick) return;
  for (const {typeId, dimension, location} of left) {
    const part = splits(typeId);
    for (const entity of world.getDimension(dimension).getEntities({location, maxDistance: 2 * reachOf(part)})) {
      const key = spawnOrderKey(entity.id);
      if (settled.has(entity.id) || !changes(entity.typeId) || !key || announced && !newer(key, announced)) continue;
      const from = originOf(entity, part);
      if (!from) continue;
      settled.add(entity.id);
      handOver(from, entity);
    }
  }
}

/** The cause is `Event` for a mob that gets an event of its own with the change, such as a drowned. */
function inherit(entity: Entity, cause: EntityInitializationCause): void {
  if (!left.length || leftAt !== system.currentTick || settled.has(entity.id) || !changes(entity.typeId)) return;
  const part = cause === EntityInitializationCause.Born && splits(entity.typeId);
  if (!part && cause !== EntityInitializationCause.Transformed && cause !== EntityInitializationCause.Event) return;
  const from = originOf(entity, part);
  if (from) handOver(from, entity);
}

export function trackSuccessors(): void {
  world.beforeEvents.entityRemove.subscribe(({removedEntity}) => { attempt(() => remember(removedEntity)); });
  world.afterEvents.entitySpawn.subscribe(({entity, cause}) => {
    attempt(() => {
      if (!entity.isValid) return;
      inherit(entity, cause);
      const key = spawnOrderKey(entity.id);
      if (key && (!announced || newer(key, announced))) announced = key;
    });
  });
}
