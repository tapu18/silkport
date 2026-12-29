import { system, world, type Entity } from "@minecraft/server";
import { isPendingId, pendingMarker, spawnPending, whenSpawned } from "./pending-markers.ts";

// Entities that the runtime had to replace by a new one because Bedrock cannot change them in place: paintings (#1200, #1350) and
// dropped items (#970, #1353). So does the entity of a marker that waited for its spawn (#1877). The new entity takes over the place of the old one in running commands and in Java's order.

/** Commands end in the tick that started them. */
const keptTicks = 2;
const replacements = new Map<string, {id: string; tick: number}>();

/** The ID of the entity that now stands for `id`. Contexts keep the ID of their executor, so `@s` in later lines names the old one. */
export function currentId(id: string): string {
  for (let next = replacements.get(id); next; next = replacements.get(id)) id = next.id;
  return id;
}
/** `world.getEntity` for an ID that a running command may have kept from before the entity was replaced. Spawns a marker that waits. */
export function currentEntity(id: string): Entity | undefined {
  const now = currentId(id);
  if (!isPendingId(now)) return world.getEntity(now);
  spawnPending(now);
  const spawned = currentId(now);
  return spawned === now ? undefined : world.getEntity(spawned);
}
/** The same, but a marker that waits stays as it is: only for code that uses nothing but what `PendingMarker` has. */
export function presentEntity(id: string): Entity | undefined {
  const now = currentId(id);
  return isPendingId(now) ? pendingMarker(now) as unknown as Entity | undefined : world.getEntity(now);
}
whenSpawned((old, {id}) => { replacements.set(old, {id, tick: system.currentTick}); });

/** The ID that gives an entity its place in the spawn order. A replacement keeps the place of the first entity, also after a restart. */
const orderProperty = "je2be:spawn_order";
const orders = new Map<string, string>();
export const orderId = (id: string): string => orders.size ? orders.get(id) ?? id : id;

export function markReplaced(old: string, copy: Entity): void {
  const order = orderId(old);
  copy.setDynamicProperty(orderProperty, order);
  orders.set(copy.id, order);
  replacements.set(old, {id: copy.id, tick: system.currentTick});
}

/** Runs before the commands of a tick. */
export function forgetReplaced(): void {
  for (const [id, {tick}] of replacements) if (system.currentTick - tick > keptTicks) replacements.delete(id);
}

export function trackReplaced(): void {
  world.afterEvents.entityLoad.subscribe(({entity}) => {
    const order = entity.isValid ? entity.getDynamicProperty(orderProperty) : undefined;
    if (typeof order === "string") orders.set(entity.id, order);
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { orders.delete(removedEntityId); });
}
