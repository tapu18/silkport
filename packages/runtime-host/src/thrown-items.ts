import { system, world, type Entity, type Player, type Vector3 } from "@minecraft/server";
import { pickupDelay, setPickupDelay } from "./dropped-item.ts";
import { attempt } from "./host-result.ts";
import { ensureJavaUuid, uuidString } from "./java-uuid.ts";

// Who threw a dropped item (#1796, poc/item-thrower). Bedrock names the player in `entityItemDrop`, which comes after the
// functions of the tick that first sees the item. Until then its position and velocity tell who threw it.

export const throwerProperty = "je2be:thrower";
/** What Java gives an item that a player throws, dies with or leaves in a closed screen. */
const thrownDelay = 40;
/** A thrown item starts this far below the head and flies this fast where the player looks. */
const belowHead = 0.4, speed = 0.3;
/** Bedrock moves an item by its velocity, then slows it by the drag. Gravity comes before both. */
const drag = 0.98, gravity = 0.04;
/** The player can move and turn in the same tick. */
const near = 0.6, alike = 0.1;

const isItem = (entity: Entity) => entity.typeId === "minecraft:item";
/** Items whose spawn or load event has come. */
const announced = new Set<string>();
/** Items whose thrower was found or written before their event. */
const decided = new Set<string>();
/** The last tick in which the runtime ran a native `give`, whose overflow raises the event too. */
let gave = -1;
export const markGive = (): void => { gave = system.currentTick; };

const distance = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const alive = (player: Entity) => (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0;

/** Whether an item in its first tick flies as if this player had just thrown it. */
function threw(player: Player, item: Entity): boolean {
  const head = player.getHeadLocation(), view = player.getViewDirection(), at = item.location, velocity = item.getVelocity();
  const moved = {x: velocity.x / drag, y: velocity.y / drag, z: velocity.z / drag};
  return distance({x: at.x - moved.x, y: at.y - moved.y + belowHead, z: at.z - moved.z}, head) < near
    && distance({x: moved.x, y: moved.y + gravity, z: moved.z}, {x: view.x * speed, y: view.y * speed, z: view.z * speed}) < alike;
}

/** Whether an item is where a throw starts. The tick of a real client's throw has already moved it when functions run. */
function unmoved(player: Entity, {location: {x, y, z}}: Entity): boolean {
  return distance({x, y: y + belowHead, z}, player.getHeadLocation()) < 0.01;
}

function record(item: Entity, player: Entity): void {
  ensureJavaUuid(player);
  item.setDynamicProperty(throwerProperty, uuidString(player));
}

/** Find the thrower of an item whose event has not come yet. Call before reading what a throw sets. */
export function settleThrown(item: Entity): void {
  if (!isItem(item) || announced.has(item.id) || decided.has(item.id)) return;
  const player = item.dimension.getPlayers({location: item.location, maxDistance: 4}).find(found => alive(found) && threw(found, item));
  if (!player) return;
  // A chain of command blocks that must not write cannot record it. The event does so later in the tick.
  if (!attempt(() => record(item, player)).ok) return;
  decided.add(item.id);
  if (pickupDelay(item) === undefined) setPickupDelay(item, thrownDelay);
}
/** A command wrote the thrower, which the event must not replace. */
export function markThrowerWritten(item: Entity): void { if (!announced.has(item.id)) decided.add(item.id); }

export function trackThrownItems(): void {
  const announce = ({entity}: {entity: Entity}) => { if (entity.isValid && isItem(entity)) announced.add(entity.id); };
  world.afterEvents.entitySpawn.subscribe(announce);
  world.afterEvents.entityLoad.subscribe(announce);
  world.afterEvents.entityItemDrop.subscribe(({entity, items}) => {
    if (!entity.isValid || entity.typeId !== "minecraft:player") return;
    // Java names no thrower for the items of a dead player.
    const throws = alive(entity) && gave !== system.currentTick;
    // BDS gives `items` as a list that `for...of` rejects.
    items.forEach(item => {
      if (!item.isValid) return;
      if (throws && !decided.has(item.id)) record(item, entity);
      if (gave !== system.currentTick && pickupDelay(item) === undefined) {
        // Functions first see an item that a script or a command dropped after them in the next tick.
        setPickupDelay(item, unmoved(entity, item) ? thrownDelay + 1 : thrownDelay);
      }
      decided.delete(item.id);
    });
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => {
    announced.delete(removedEntityId);
    decided.delete(removedEntityId);
  });
}
