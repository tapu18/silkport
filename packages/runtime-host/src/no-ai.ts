import { system, world, type Entity, type Vector2, type Vector3 } from "@minecraft/server";
import { canStopType, isHeldType, javaEntityType, nbt } from "@je2be/core/host";
import { hurtByCommand } from "./damage.ts";
import { hasGivenOwner, type FieldRead } from "./entity-state.ts";

// Java's `NoAI`, by setting the movement to 0 (#1179, #1295, docs/findings/04-Script-API/1295-noai-movement.md). Types that
// move without it are also put back every tick (#1306, docs/findings/04-Script-API/1306-noai-held-mobs.md).
// Java also keeps their rotation, while Bedrock turns the pitch back to 0 and lets them look around (#604). So it is held
// here and written again every tick (#1954). Unlike the pitch of an armor stand (stand-pitch.ts), a turn by something else
// than the runtime cannot be told from the mob's own, so the converter moves such command blocks to the runtime.

/** Whether the runtime reproduces `NoAI` on the entity (core features/entity/no-ai.ts). */
export const canStop = (entity: Entity): boolean => canStopType(javaEntityType(entity.typeId));

/**
 * Its presence is the Java flag; Bedrock saves both it and the movement of 0. It holds the movement when the flag was
 * set, but the release gives back the default, which can change meanwhile (a panda's personality comes after its
 * spawn). attributes.ts applies a changed `movement_speed` on top.
 */
const stoppedProperty = "je2be:no_ai_movement";
/** Where a held mob belongs, for the time that it is not loaded: Bedrock can save it a step away from there. */
const placeProperty = "je2be:no_ai_place";
/** Java's rotation of a stopped mob. */
const facingProperty = "je2be:no_ai_rotation";
/** A mob that is farther from its place than its own step was moved by something the runtime did not see. */
const STEP = 1;

export const isStopped = (entity: Entity) => entity.getDynamicProperty(stoppedProperty) !== undefined;

/** The stopped entities this session has seen, to keep their movement at 0, with the rotation that each has in Java. */
const stopped = new Map<string, Vector2>();
/** Of those, the ones that are put back every tick, and where. A mob that rides has no place of its own. */
const places = new Map<string, Vector3 | undefined>();

const same = (a: Vector3, b: Vector3) => a.x === b.x && a.y === b.y && a.z === b.z;
const apart = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function settle(entity: Entity, place: Vector3 | undefined): void {
  places.set(entity.id, place);
  entity.setDynamicProperty(placeProperty, place);
}

const sameAngles = (a: Vector2, b: Vector2) => a.x === b.x && a.y === b.y;
function face(entity: Entity, {x, y}: Vector2): void {
  stopped.set(entity.id, {x, y});
  entity.setDynamicProperty(facingProperty, {x, y, z: 0});
}
function restoreFacing(entity: Entity, facing: Vector2): void {
  if (!sameAngles(entity.getRotation(), facing)) entity.setRotation(facing);
}
/** Take over what turned the mob since its rotation was written. A teleport leaves 89 degrees of a steeper pitch: `steep`, of the one it gave. */
function takeFacing(entity: Entity, steep: boolean): void {
  const facing = stopped.get(entity.id);
  if (!facing) return;
  const {x, y} = entity.getRotation();
  if (sameAngles({x, y}, facing)) return;
  const limited = Math.abs(x) === 89 && (steep || Math.abs(facing.x) > 89 && Math.sign(x) === Math.sign(facing.x));
  face(entity, {x: limited ? Math.sign(x) * 90 : x, y});
  if (limited) entity.setRotation({x: Math.sign(x) * 90, y});
}
/** The Java rotation of a stopped mob, which Bedrock can have changed since. */
export const stoppedRotation = (entity: Entity): Vector2 | undefined => stopped.get(entity.id);
/** The runtime has turned the entity. */
export function noteFacing(entity: Entity): void {
  if (stopped.has(entity.id)) face(entity, entity.getRotation());
}
/** Before a Bedrock command or implementation that turns `self`, or any entity: what to do after it, so that stopped mobs keep what it gave them. */
export function watchFacings(steep: boolean, self?: Entity): (() => void) | undefined {
  const watched = (self ? [self.id] : [...stopped.keys()]).flatMap(id => {
    const facing = stopped.get(id), entity = facing && world.getEntity(id);
    if (!entity?.isValid) return [];
    restoreFacing(entity, facing!);
    return [entity];
  });
  if (watched.length) return () => { for (const entity of watched) if (entity.isValid) takeFacing(entity, steep); };
}

/**
 * What Bedrock begins on a mob by an event of its definition, and the event of the same definition that takes it back in the
 * same tick (#2042, docs/findings/04-Script-API/2042-noai-more-mobs.md): turning into another mob, the fuse of a creeper, and
 * the teleports of an enderman, which has none while it rides. The definition begins it again every tick, except for the fuse.
 */
const undoing: Readonly<Record<string, string>> = {
  start_zombification_event: "stop_zombification_event",
  "minecraft:start_transforming_into_drowned": "minecraft:stop_transforming",
  "minecraft:start_transforming_into_frostbite": "minecraft:stop_transforming",
  "minecraft:start_transforming_into_zombie": "minecraft:stop_transforming",
  got_in_powder_snow: "got_out_of_powder_snow",
  "minecraft:start_exploding": "minecraft:stop_exploding",
};
const LIT = "minecraft:start_exploding", UNLIT = "minecraft:stop_exploding";
const RIDES = "minecraft:started_riding", WALKS = "minecraft:stopped_riding";
/** Stopped creepers next to a target, which Bedrock lights only when it comes: `undoing` until our own event has been reported. */
const lit = new Map<string, "undoing" | "undone">();
const isEnderman = (entity: Entity) => entity.typeId === "minecraft:enderman";

function trackEvents(): void {
  world.afterEvents.dataDrivenEntityTrigger.subscribe(({entity, eventId}) => {
    if (!entity.isValid) return;
    if (eventId === UNLIT) {
      if (lit.get(entity.id) === "undoing") lit.set(entity.id, "undone");
      else lit.delete(entity.id);
      return;
    }
    // After a restart, the first events can come before the mob is listed.
    if (!stopped.has(entity.id) && !isStopped(entity)) return;
    if (eventId === WALKS) { if (isEnderman(entity)) entity.triggerEvent(RIDES); return; }
    if (eventId === LIT) lit.set(entity.id, "undoing");
    entity.triggerEvent(undoing[eventId]!);
  }, {eventTypes: [...Object.keys(undoing), WALKS, UNLIT]});
}

/** Java saves the flag only while it is set. */
export const readNoAi = (entity: Entity): FieldRead => isStopped(entity) ? {value: nbt.byte(1)} : {};

export function writeNoAi(entity: Entity, noAi: boolean): void {
  if (!canStop(entity)) throw Error(`NoAI: Bedrock cannot stop ${entity.typeId}`);
  if (isStopped(entity) === noAi) return;
  const movement = entity.getComponent("minecraft:movement");
  if (!movement) throw Error(`NoAI: ${entity.typeId} has no movement component`);
  const before = movement.currentValue;
  if (!movement.setCurrentValue(noAi ? 0 : movement.defaultValue)) throw Error("NoAI: Bedrock rejected the movement");
  entity.setDynamicProperty(stoppedProperty, noAi ? before : undefined);
  if (noAi) {
    face(entity, entity.getRotation());
    entity.clearVelocity();
    if (isHeldType(javaEntityType(entity.typeId))) settle(entity, entity.location);
    if (isEnderman(entity)) entity.triggerEvent(RIDES);
  } else {
    stopped.delete(entity.id);
    entity.setDynamicProperty(facingProperty, undefined);
    if (places.delete(entity.id)) entity.setDynamicProperty(placeProperty, undefined);
    if (lit.delete(entity.id)) entity.triggerEvent(LIT);
  }
}

/** Bedrock sets the movement back to its default when an effect begins or ends, and the mob walks again (#1295). */
function hold(entity: Entity): void {
  const movement = entity.getComponent("minecraft:movement");
  if (movement && movement.currentValue !== 0) movement.setCurrentValue(0);
}

/**
 * Put a held mob back. The teleport is needed even if it has not moved: it is what keeps slimes and rabbits from jumping.
 * It can limit the pitch, so the rotation is written after it. A place that Bedrock refuses must not stop the others.
 */
function putBack(entity: Entity, place: Vector3 | undefined): void {
  if (entity.getComponent("minecraft:riding")) { if (place) settle(entity, undefined); return; }
  const at = entity.location;
  // A shulker goes farther by itself when it is hurt.
  if (!place || apart(at, place) > STEP && entity.typeId !== "minecraft:shulker") settle(entity, place = at);
  entity.tryTeleport(place);
}

/** Before a command that can move entities: what to do after it, so that a held mob stays where the command put it. */
export function watchPlaces(): (() => void) | undefined {
  if (!places.size) return;
  const before = [...places.keys()].flatMap(id => {
    const entity = world.getEntity(id);
    return entity?.isValid ? [{entity, at: entity.location, dimension: entity.dimension.id}] : [];
  });
  return () => {
    for (const {entity, at, dimension} of before) {
      if (entity.isValid && places.has(entity.id) && (!same(entity.location, at) || entity.dimension.id !== dimension)) settle(entity, entity.location);
    }
  };
}
/** Whether a Bedrock command can move an entity. */
export const movesEntities = (command: string): boolean => /(?:^|\brun )(?:tp|teleport|spreadplayers|ride|function) /.test(command);

/** The runtime has moved the entity. */
export function notePlace(entity: Entity): void {
  if (places.has(entity.id)) settle(entity, entity.location);
}

/** The effect of the potion that a wandering trader drinks at night, which lasts 3 minutes. */
const isNightDrink = (type: string, duration: number) => /^(?:minecraft:)?invisibility$/i.test(type) && duration === 3600;

/** What a stopped mob does without moving. Commands can still make it the source of damage or the owner of a projectile. */
function trackDeeds(): void {
  world.beforeEvents.entityHurt.subscribe(event => {
    if (!stopped.size) return;
    const {damagingEntity, damagingProjectile, cause} = event.damageSource;
    if (!damagingEntity || !stopped.has(damagingEntity.id) || cause === "thorns" || hurtByCommand(event.hurtEntity)) return;
    if (!(damagingProjectile?.isValid && hasGivenOwner(damagingProjectile))) event.cancel = true;
  });
  world.afterEvents.entitySpawn.subscribe(({entity, cause}) => {
    if (!stopped.size || !entity.isValid) return;
    if (entity.typeId === "minecraft:vex") {
      // Only an evoker's spell creates one by an event. It does not say whose.
      if (cause !== "Event") return;
      const [evoker] = entity.dimension.getEntities({type: "minecraft:evocation_illager", location: entity.location, maxDistance: 16, closest: 1});
      if (evoker && stopped.has(evoker.id)) entity.remove();
      return;
    }
    const owner = entity.getComponent("minecraft:projectile")?.owner;
    if (owner && stopped.has(owner.id) && !hasGivenOwner(entity)) entity.remove();
  });
  world.beforeEvents.effectAdd.subscribe(event => {
    const {entity, effectType, duration} = event;
    if (stopped.size && entity.typeId === "minecraft:wandering_trader" && stopped.has(entity.id) && isNightDrink(effectType, duration)) event.cancel = true;
  });
}

export function trackStopped(): void {
  const note = (entity: Entity) => {
    if (!entity.isValid || !isStopped(entity)) return;
    const facing = entity.getDynamicProperty(facingProperty);
    if (typeof facing === "object") stopped.set(entity.id, {x: facing.x, y: facing.y});
    else face(entity, entity.getRotation());
    if (!isHeldType(javaEntityType(entity.typeId)) || places.has(entity.id)) return;
    const place = entity.getDynamicProperty(placeProperty), at = entity.location;
    // A copy of the mob, as in a structure, has the place of the first.
    if (typeof place === "object" && apart(place, at) <= STEP) places.set(entity.id, place);
    else settle(entity, at);
  };
  world.afterEvents.entityLoad.subscribe(({entity}) => note(entity));
  const noteLoaded = () => {
    for (const id of ["overworld", "nether", "the_end"]) for (const entity of world.getDimension(id).getEntities()) note(entity);
  };
  world.afterEvents.worldLoad.subscribe(noteLoaded);
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { stopped.delete(removedEntityId); places.delete(removedEntityId); lit.delete(removedEntityId); });
  world.afterEvents.effectAdd.subscribe(({entity}) => { if (stopped.has(entity.id) && entity.isValid) hold(entity); });
  trackDeeds();
  trackEvents();
  // Registered before the runtime tick, so that commands see the mobs in their places.
  system.runInterval(() => {
    for (const [id, facing] of stopped) {
      const entity = world.getEntity(id);
      if (!entity?.isValid) continue;
      if (places.has(id)) putBack(entity, places.get(id));
      restoreFacing(entity, facing);
    }
  }, 1);
}

/** Run every tick. An entity in an unloaded chunk stays listed until it is removed. */
export function tickStopped(): void {
  for (const id of stopped.keys()) {
    const entity = world.getEntity(id);
    if (entity?.isValid) hold(entity);
  }
}
