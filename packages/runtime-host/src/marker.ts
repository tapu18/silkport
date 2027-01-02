import { world, type Entity, type Vector3 } from "@minecraft/server";
import { entityUuid, savedOnGround, type EntityInitialState, type NbtCompound } from "@je2be/core/host";
import { settleAbovePlates } from "./above-plates.ts";
import { dimensionOf } from "./dimension.ts";
import { copyCustomData, javaUuidProperty, setEntityName, writeCustomData } from "./entity-nbt.ts";
import { turn } from "./exact-rotation.ts";
import { randomUuid, summonUuid } from "./java-uuid.ts";
import { holdOnGround } from "./on-ground.ts";
import { dropPending, holdMarker, markerType, spawnPending, type PendingMarker } from "./pending-markers.ts";

/**
 * Summon a marker, whose Java UUID must be unused in every dimension. As in Java, `Pos` in the NBT does not move it (#1358).
 * Inside a tick it waits for its spawn (#1877).
 */
export function spawnMarker(dimension: string, position: Vector3, initial: NbtCompound, uuid?: string, name?: EntityInitialState["name"]): Entity {
  const named = uuid ?? entityUuid(initial);
  // A random UUID is made when something needs it.
  if (named !== undefined) summonUuid(initial, named);
  const target = dimensionOf(dimension), marker = holdMarker(target, position, spawnHeld);
  // The markers that wait are older.
  if (!marker) { spawnPending(); return placeMarker(dimension, position, initial, named ?? randomUuid(), name); }
  const entity = marker as unknown as Entity;
  try {
    if (named !== undefined) entity.setDynamicProperty(javaUuidProperty, named);
    initialize(entity, initial, name);
    return entity;
  } catch (error) { dropPending(marker.id); throw error; }
}

/** The entity of a marker that waited. */
function spawnHeld(marker: PendingMarker): Entity {
  const entity = marker.dimension.spawnEntity(markerType, marker.location);
  try {
    for (const [key, value] of marker.properties) entity.setDynamicProperty(key, value);
    if (!marker.properties.has(javaUuidProperty)) entity.setDynamicProperty(javaUuidProperty, randomUuid());
    copyCustomData(marker as unknown as Entity)?.(entity);
    if (marker.nameTag) entity.nameTag = marker.nameTag;
    for (const tag of marker.tags) entity.addTag(tag);
    entity.setRotation(marker.getRotation());
    finish(entity);
    return entity;
  } catch (error) { entity.remove(); throw error; }
}

/**
 * Publish only a fully initialized entity; a failed spawn leaves no selectable partial record. Shared by summon and the
 * restore of saved markers (#836), which checks Java UUID uniqueness itself: the converter rejects duplicates, so it
 * scans no other entities. The restore sets the name itself, to report a failure per field.
 */
export function placeMarker(dimension: string, position: Vector3, initial: NbtCompound, uuid: string, name?: EntityInitialState["name"]): Entity {
  const entity = world.getDimension(dimension).spawnEntity(markerType, position);
  try {
    entity.setDynamicProperty(javaUuidProperty, uuid);
    initialize(entity, initial, name);
    finish(entity);
    return entity;
  } catch (error) { entity.remove(); throw error; }
}

function initialize(entity: Entity, initial: NbtCompound, name: EntityInitialState["name"]): void {
  const tags = initial.value.get("Tags");
  const data = initial.value.get("data");
  const rotation = initial.value.get("Rotation");
  // Without a record, `data` reads as an empty compound.
  if (data?.type === "compound" && data.value.size) writeCustomData(entity, data);
  holdOnGround(entity, savedOnGround(initial));
  if (name) setEntityName(entity, name.display, name.stored);
  if (tags?.type === "list") for (const tag of tags.value) {
    if (tag.type === "string" && !entity.addTag(tag.value) && !entity.hasTag(tag.value)) throw Error("marker tag was rejected");
  }
  if (rotation?.type === "list" && rotation.value.length === 2) {
    const [yaw, pitch] = rotation.value.map(v => Number(v.value));
    if (Number.isFinite(yaw) && Number.isFinite(pitch)) turn(entity, {x: pitch!, y: yaw!});
  }
}
function finish(entity: Entity): void {
  settleAbovePlates(entity);
  entity.setDynamicProperty("je2be:marker_ready", true);
}
