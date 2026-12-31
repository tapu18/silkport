import { system, world, type Dimension, type Entity, type Vector3 } from "@minecraft/server";
import { isDisplayType, type Position } from "@je2be/core/host";
import { position, writtenBounds } from "./block-writes.ts";
import { placeText } from "./display.ts";
import { attempt } from "./host-result.ts";
import { entityBox } from "./interaction.ts";
import { isPendingId } from "./pending-markers.ts";
import { moveOnly } from "./stand-pitch.ts";

// Java's markers, displays, interactions and item frames press no pressure plate and trip no wire. In Bedrock every entity
// does, whatever its definition says (#1763, docs/findings/04-Script-API/1763-pressure-plates.md). So a stand-in whose place is in
// such a block stays higher in the same block, and the runtime keeps answering with Java's place.

// Below the world, Bedrock removes the stand-ins that it does not run as mobs, and Java keeps them (#1816). Those stay at a
// height that it allows, in the same way. No block is there that could tell the difference.

/** Java's height of an entity that is higher in Bedrock. */
const property = "je2be:above_plate";
const lifts = {plate: 0.3125, wire: 0.5};
/** The heights of the raised entities: Java's one, and where Bedrock has them. A native `tp` may have moved one since. */
const raised = new Map<string, {y: number; at: Vector3}>();

/**
 * The displays that stay in a plate or a wire because a mob rides them: Java's rider presses it, and Bedrock's would rise with the
 * display (#1765). With the tick from which an empty seat counts, because Bedrock seats a rider again some ticks after it loads both.
 */
const carrying = new Map<string, number>();
const SEATING_TICKS = 40;
const hasRider = (entity: Entity): boolean => isDisplayType(entity.typeId) && !!entity.getComponent("minecraft:rideable")?.getRiders().length;

const isStandIn = (type: string) => type === "je2be:marker" || type === "je2be:interaction" || isFrame(type) || isDisplayType(type);
const liftOf = (type: string | undefined): number => type === undefined ? 0 : type.endsWith("pressure_plate") ? lifts.plate : /^minecraft:trip_?wire$/i.test(type) ? lifts.wire : 0;

const isFrame = (type: string) => type === "je2be:item_frame" || type === "je2be:glow_item_frame";
/** Bedrock removes them from somewhere between 16 and 19 blocks below the world. */
const VOID_DEPTH = 16;
const lowest = (dimension: Dimension): number => dimension.heightRange.min - VOID_DEPTH;
/** No dimension starts above 0, so most places need no look at its range. */
const inVoid = (dimension: Dimension, y: number): boolean => y < 0 && y < lowest(dimension);

/** Undefined outside the world and the loaded chunks, where there is no block to press. */
function typeAt(dimension: Dimension, at: Vector3): string | undefined {
  const type = attempt(() => dimension.getBlock(at)?.typeId);
  return type.ok ? type.value : undefined;
}

/** Java's place of a raised entity. Undefined for all others, which costs a map lookup. */
export function raisedLocation(entity: Entity, id = entity.id): Vector3 | undefined {
  const known = raised.size ? raised.get(id) : undefined;
  if (!known) return;
  const {x, y, z} = entity.location, {at} = known;
  return x === at.x && y === at.y && z === at.z ? {x, y: known.y, z} : undefined;
}
/** Whether Java's place of the entity may differ. */
export const isRaised = (id: string): boolean => raised.size > 0 && raised.has(id);
export const javaLocation = (entity: Entity): Vector3 => raisedLocation(entity) ?? entity.location;
export const raisedBy = (entity: Entity): number => raised.size ? entity.location.y - javaLocation(entity).y : 0;

function liftAt(entity: Entity, {x, y, z}: Vector3): number {
  const {dimension} = entity, reach = entity.typeId === "je2be:interaction" ? entityBox(entity).extent : {x: 0, z: 0};
  // A plate looks for entities a sixteenth inside its block.
  const [dx, dz] = [reach.x, reach.z].map(n => n - Math.min(n, 0.0625)) as [number, number];
  let lift = 0;
  for (let bx = Math.floor(x - dx); bx <= Math.floor(x + dx); bx++) for (let bz = Math.floor(z - dz); bz <= Math.floor(z + dz); bz++) {
    lift = Math.max(lift, liftOf(typeAt(dimension, {x: bx, y: Math.floor(y), z: bz})));
  }
  return lift;
}

/** Call after something placed or moved the entity, or changed the block it is in. */
export function settleAbovePlates(entity: Entity): void {
  // A marker that waits for its spawn presses nothing, and is settled after it.
  if (!isStandIn(entity.typeId) || isPendingId(entity.id)) return;
  const at = javaLocation(entity), floor = Math.floor(at.y);
  const sunk = inVoid(entity.dimension, at.y) && !isFrame(entity.typeId);
  const above = sunk ? lowest(entity.dimension) : at.y - floor < lifts.wire ? Math.max(at.y, floor + liftAt(entity, at)) : at.y;
  const carries = !sunk && above !== at.y && hasRider(entity), y = carries ? at.y : above;
  const before = entity.location.y;
  if (before !== y) moveOnly(entity, () => entity.teleport({...at, y}));
  if (y !== at.y) {
    raised.set(entity.id, {y: at.y, at: entity.location});
    entity.setDynamicProperty(property, at.y);
    carrying.delete(entity.id);
  } else {
    const wasRaised = raised.delete(entity.id), wasCarrying = carrying.delete(entity.id);
    if (carries) carrying.set(entity.id, 0);
    if (carries !== wasCarrying || wasRaised) entity.setDynamicProperty(property, carries ? at.y : undefined);
    if (!wasRaised) return;
  }
  placeText(entity);
}

function settleIn(dimension: Dimension, location: Vector3, volume: Vector3): void {
  const found = attempt(() => dimension.getEntities({location, volume}));
  if (found.ok) for (const entity of found.value) if (entity.isValid) settleAbovePlates(entity);
}

/** After a command that may have placed a plate or a wire where a stand-in already is. Other ways to place one are seen when it is pressed. */
export function settleWrittenPlates(dimension: string, origin: Position | undefined, command: string): void {
  if (!/^(?:execute .* run )?(?:setblock|fill) .*(?:pressure_plate|trip_?wire)/i.test(command)) return;
  for (const {from, to} of writtenBounds(origin, command) ?? []) {
    const [x, y, z] = from.map((n, i) => Math.min(n, to[i]!)) as Position;
    settleIn(world.getDimension(dimension), {x, y, z}, {x: Math.abs(from[0] - to[0]) + 1, y: Math.abs(from[1] - to[1]) + 1, z: Math.abs(from[2] - to[2]) + 1});
  }
}

/** After a delegated `tp` that names its targets. It does not tell which entities it moved, but it moves them all to one place. */
export function settleTeleported(dimension: string, origin: Position, command: string): void {
  const to = position(/(?:^|\brun )(?:tp|teleport) (?!@s ).*? ([~\-.\d]\S* [~\-.\d]\S* [~\-.\d]\S*)/.exec(command)?.[1]!.split(" ") ?? [], origin);
  if (to) settleMoved(dimension, {x: to[0], y: to[1], z: to[2]});
}
/** After entities moved to one place without a command that Bedrock ran. */
export function settleMoved(dimension: string, at: Vector3): void {
  const target = world.getDimension(dimension);
  if (inVoid(target, at.y) || liftOf(typeAt(target, at))) settleIn(target, at, {x: 1, y: 1, z: 1});
}

function restore(entity: Entity): void {
  const y = isStandIn(entity.typeId) ? entity.getDynamicProperty(property) : undefined;
  if (typeof y !== "number") return;
  const at = entity.location, lift = at.y - Math.floor(at.y);
  if (y === at.y) carrying.set(entity.id, system.currentTick + SEATING_TICKS);
  else if (y < at.y && at.y === lowest(entity.dimension) || Math.floor(y) === Math.floor(at.y) && (lift === lifts.plate || lift === lifts.wire)) raised.set(entity.id, {y, at});
}

/** Riders leave in many ways, and Bedrock reports none of them. */
function raiseLeft(): void {
  for (const [id, from] of carrying) {
    if (system.currentTick < from) continue;
    const entity = world.getEntity(id);
    if (entity?.isValid && !hasRider(entity)) settleAbovePlates(entity);
  }
}

export function trackAbovePlates(): void {
  const pressed = (sources: readonly Entity[], dimension: Dimension, at: Vector3) => {
    if (sources.some(source => source?.isValid && isStandIn(source.typeId))) settleIn(dimension, at, {x: 1, y: 1, z: 1});
  };
  world.afterEvents.pressurePlatePush.subscribe(({source, dimension, block}) => pressed([source], dimension, block.location));
  world.afterEvents.tripWireTrip.subscribe(({sources, dimension, block}) => pressed(sources, dimension, block.location));
  world.afterEvents.entityLoad.subscribe(({entity}) => { if (entity.isValid) restore(entity); });
  world.afterEvents.worldLoad.subscribe(() => { for (const id of ["overworld", "nether", "the_end"]) world.getDimension(id).getEntities().forEach(restore); });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { raised.delete(removedEntityId); carrying.delete(removedEntityId); });
  system.runInterval(raiseLeft);
}
