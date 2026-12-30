import { system, world, type AABB, type Entity, type Player } from "@minecraft/server";
import { serializeStorage, savedOnGround, nbt, interactionSizeEvent, type NbtCompound, type EntityFieldUpdate } from "@je2be/core/host";
import { settleAbovePlates } from "./above-plates.ts";
import { DecodedNbt } from "./decoded-nbt.ts";
import { javaUuid, javaUuidProperty, writeCustomData } from "./entity-nbt.ts";
import { randomUuid, summonUuid } from "./java-uuid.ts";
import { turn } from "./exact-rotation.ts";
import { holdOnGround } from "./on-ground.ts";

const property = "je2be:interaction_nbt";
const fields = ["width", "height", "response", "interaction", "attack"];

let lowEyes = false;
/** Whether the converted world comes from a Java version before 1.21.2. */
export const setLowInteractionEyes = (on: boolean): void => { lowEyes = on; };

/** Interactions whose size changed since they were loaded. Java recomputes the eyes only then, and forgets that at the next load. */
const resized = new Set<string>();

/**
 * How far above its feet the eyes of an interaction are in Java (#1738): 85% of its height, but 0 for one that has kept the
 * default size of 1x1 since it was loaded, and for every interaction before Java 1.21.2.
 */
export function interactionEyeHeight(entity: Entity): number {
  if (lowEyes || typeof entity.getDynamicProperty(property) !== "string") return 0;
  const {value} = readInteraction(entity), width = Number(value.get("width")?.value), height = Number(value.get("height")?.value);
  return width === 1 && height === 1 && !resized.has(entity.id) ? 0 : Math.fround(height * Math.fround(0.85));
}

const decoded = new DecodedNbt();
/** Callers must not change the returned value. */
export function readInteraction(entity: Entity): NbtCompound {
  const encoded = entity.getDynamicProperty(property);
  if (typeof encoded !== "string") throw Error("interaction NBT is not initialized");
  return decoded.read(entity.id, encoded);
}

/**
 * Bedrock lets every click through an entity whose hit box changed until it is teleported in a later tick, or loaded again
 * (#1864). `system.run` may still run in this tick.
 */
function refreshHitBox(entity: Entity): void {
  system.runTimeout(() => { if (entity.isValid && !entity.getComponent("minecraft:riding")) entity.teleport(entity.location); }, 1);
}

/** The box of an entity. `getAABB` answers for the vanilla type that an interaction runs as, whatever its definition says (#1864). */
export function entityBox(entity: Entity): AABB {
  if (entity.typeId !== "je2be:interaction" || typeof entity.getDynamicProperty(property) !== "string") return entity.getAABB();
  const {value} = readInteraction(entity), {x, y, z} = entity.location;
  const half = Number(value.get("width")?.value) / 2, tall = Number(value.get("height")?.value) / 2;
  return {center: {x, y: y + tall, z}, extent: {x: half, y: tall, z: half}};
}

export function writeInteractionFields(entity: Entity, update: NonNullable<EntityFieldUpdate["interactionFields"]>): void {
  const previous = readInteraction(entity);
  const next = nbt.compound(new Map(previous.value));
  for (const [key, value] of Object.entries(update)) {
    if (value) next.value.set(key, value);
    else next.value.delete(key);
  }
  const encoded = serializeStorage(next);
  // Dynamic strings have a UTF-8 byte limit. This state contains only the five interaction fields.
  if (Array.from(encoded).reduce((n, c) => n + (c.codePointAt(0)! > 0xffff ? 4 : c.charCodeAt(0) > 0x7ff ? 3 : c.charCodeAt(0) > 0x7f ? 2 : 1), 0) > 32767) throw Error("interaction NBT exceeds dynamic property capacity");
  const width = next.value.get("width"), height = next.value.get("height");
  if (width?.type !== "float" || height?.type !== "float" || !Number.isFinite(width.value) || !Number.isFinite(height.value) || width.value < 0 || height.value < 0) throw Error("invalid interaction dimensions");
  const changed = width.value !== previous.value.get("width")?.value || height.value !== previous.value.get("height")?.value;
  // Missing generated events throw rather than silently keeping a different collision box.
  if (changed) entity.triggerEvent(interactionSizeEvent(width.value, height.value));
  entity.setDynamicProperty(property, encoded);
  if (changed) {
    refreshHitBox(entity);
    settleAbovePlates(entity);
    resized.add(entity.id);
  }
}

/** Summon an interaction, whose Java UUID must be unused in every dimension. */
export function spawnInteraction(dimension: string, position: {x: number; y: number; z: number}, initial: NbtCompound, uuid?: string): Entity {
  return placeInteraction(dimension, position, initial, summonUuid(initial, uuid));
}

/**
 * Publish only a fully initialized entity. Shared by summon and the restore of saved interactions (#836), which checks
 * Java UUID uniqueness itself, like `placeMarker`.
 */
export function placeInteraction(dimension: string, position: {x: number; y: number; z: number}, initial: NbtCompound, uuid: string): Entity {
  const entity = world.getDimension(dimension).spawnEntity("je2be:interaction", position);
  try {
    entity.setDynamicProperty(javaUuidProperty, uuid);
    const value = nbt.compound({width: nbt.float(1), height: nbt.float(1), response: nbt.byte(0)});
    entity.setDynamicProperty(property, serializeStorage(value));
    const update: NonNullable<EntityFieldUpdate["interactionFields"]> = {};
    for (const key of fields) {
      const tag = initial.value.get(key);
      if (!tag) continue;
      if (key === "width" || key === "height") {
        if (typeof tag.value !== "number") throw Error("interaction dimensions must be numeric");
        update[key] = nbt.float(Math.fround(tag.value));
      } else if (key === "response") update.response = nbt.byte(tag.value ? 1 : 0);
      else if ((key === "interaction" || key === "attack") && tag.type === "compound") update[key] = tag;
    }
    writeInteractionFields(entity, update);
    holdOnGround(entity, savedOnGround(initial));
    const data = initial.value.get("data");
    if (data?.type === "compound" && data.value.size) writeCustomData(entity, data);
    const tags = initial.value.get("Tags");
    if (tags?.type === "list") for (const tag of tags.value) {
      if (tag.type !== "string" || (!entity.addTag(tag.value) && !entity.hasTag(tag.value))) throw Error("interaction tag was rejected");
    }
    const rotation = initial.value.get("Rotation");
    if (rotation?.type === "list" && rotation.value.length === 2) turn(entity, {x: Number(rotation.value[1]!.value), y: Number(rotation.value[0]!.value)});
    settleAbovePlates(entity);
    entity.setDynamicProperty("je2be:interaction_ready", true);
    return entity;
  } catch (error) { entity.remove(); throw error; }
}

/** The player of a recorded click, as Java finds it: only while that player is in the interaction's dimension (#1064). */
export function clickedPlayer(entity: Entity, field: "interaction" | "attack"): Player | undefined {
  const record = readInteraction(entity).value.get(field);
  const uuid = record?.type === "compound" ? record.value.get("player") : undefined;
  if (uuid?.type !== "intArray" || uuid.value.length !== 4) return;
  const dimension = entity.dimension.id;
  return world.getAllPlayers().find(player => player.dimension.id === dimension && javaUuid(player)?.every((part, index) => part === uuid.value[index]));
}

/** The caller supplies an attributed event. Commit before delivering advancement rewards. */
export function recordInteraction(target: Entity, player: Entity, field: "interaction" | "attack"): void {
  if (target.typeId !== "je2be:interaction" || player.typeId !== "minecraft:player") return;
  if (!javaUuid(player)) player.setDynamicProperty(javaUuidProperty, randomUuid());
  writeInteractionFields(target, {[field]: nbt.compound({player: {type: "intArray", value: Int32Array.from(javaUuid(player)!)}, timestamp: nbt.long(BigInt(world.getAbsoluteTime()))})});
}

export function registerInteractions(): void {
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { resized.delete(removedEntityId); });
  // As in Java, only `kill` removes an interaction. Bedrock delivers it as `selfDestruct` damage (#1067).
  world.beforeEvents.entityHurt.subscribe(e => {
    if (e.hurtEntity.typeId === "je2be:interaction" && e.damageSource.cause !== "selfDestruct") e.cancel = true;
  });
  world.afterEvents.entityHitEntity.subscribe(e => {
    if (e.hitEntity.typeId !== "je2be:interaction") return;
    try { recordInteraction(e.hitEntity, e.damagingEntity, "attack"); }
    catch (error) { console.warn("[je2be] interaction event failed: " + error); }
  });
}
