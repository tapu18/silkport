import { EntityInitializationCause, system, world, type Entity, type ItemStack } from "@minecraft/server";
import { nbt, type RuntimeState } from "@je2be/core/host";
import { droppedStack, isMarked, marked, settleHoppers, trackMarkedPickups, unmarked } from "./apart-items.ts";
import { ageClock } from "./age-clock.ts";
import { boardScores, moveScores } from "./move-scores.ts";
import { copyLift } from "./lift.ts";
import { copyFire, settleCustomData } from "./entity-nbt.ts";
import { attempt } from "./host-result.ts";
import { markReplaced } from "./replaced-entities.ts";
import { savedProperty, saveLeaving } from "./leaving.ts";
import type { FieldRead } from "./entity-state.ts";
import type { RuntimeSession } from "./session.ts";

// The counters of dropped items that no script API exposes: `PickupDelay` (#892) and `Age` (#970, poc/entity-age).

const isItem = (entity: Entity) => entity.typeId === "minecraft:item";

/**
 * Fields of `writeEntityFields` that are only counters and properties of the runtime on a dropped item: writing them changes
 * nothing but what is read of that item (#1879, #1928), and may replace it at the end of the tick (#2022). On a mob, `age` and `owner` raise events.
 */
export const itemFields: ReadonlySet<string> = new Set(["age", "pickupDelay", "thrower", "owner"]);

// ---- Pickup delay ----

const pickupProperty = "je2be:pickup_delay";
/** Java never counts this delay down. */
const neverPickup = 32767;
const pickupDelays = new Map<string, number>();

export function pickupDelay(entity: Entity): number | undefined {
  const tracked = pickupDelays.get(entity.id);
  if (tracked !== undefined) return tracked;
  const saved = savedProperty(entity, pickupProperty, "number");
  if (saved === undefined) return;
  pickupDelays.set(entity.id, saved);
  return saved;
}

export function setPickupDelay(entity: Entity, ticks: number): void {
  pickupDelays.set(entity.id, ticks);
  if (ticks === neverPickup) separate(entity.id);
  entity.setDynamicProperty(pickupProperty, ticks);
}

// ---- Age ----

const ageProperty = "je2be:item_age";
/** Both editions remove an item at this age. */
const lifetime = 6000;
/** Java neither counts up nor removes an item with this age. */
const frozen = -32768;
/** Bedrock's own clock cannot be changed, so an item that must outlive it is spawned again this long before its end. */
const respawnMargin = 200;
/** A crash loses at most this much of the counters. Unloading and stopping save them exactly. */
const saveInterval = 200;

// ---- Items that do not merge (#2022) ----

/** Whether Java keeps an item with these counters apart from equal ones. */
export const staysApart = ({age, pickupDelay}: {age?: number | undefined; pickupDelay?: number | undefined}): boolean => age === frozen || pickupDelay === neverPickup;
/** Items whose stack has a mark, and those that get one at the end of the tick. Bedrock merges an item 25 ticks after its spawn at the earliest. */
const separated = new Set<string>(), separating = new Set<string>();
function separate(id: string): void { if (!separated.has(id)) separating.add(id); }

function separateItem(id: string, scores: RuntimeState["scores"]): void {
  const item = world.getEntity(id);
  // A new entity would lose its vehicle.
  if (!item?.isValid || !staysApart({age: ageOf(lifeOf(item)), pickupDelay: pickupDelay(item)}) || item.getComponent("minecraft:riding")) return;
  const stack = item.getComponent("minecraft:item")?.itemStack;
  if (!stack?.isStackable) return;
  if (isMarked(stack)) separated.add(id);
  else writeItemStack(item, stack, scores);
}

interface Life {
  /** The `system` tick when Bedrock's own age was 0, or -Infinity when unknown. */
  born: number;
  /** The `ageClock` tick when the Java age was 0, `frozen`, or undefined when unknown. */
  zero: number | typeof frozen | undefined;
  /** Whether a command wrote the age. The runtime ends only the lives it changed. */
  written?: true;
  failed?: true;
}
const lives = new Map<string, Life>();

const ageOf = ({zero}: Life) => zero === undefined || zero === frozen ? zero : ageClock.tick - zero;
const zeroFor = (age: number) => age === frozen ? frozen : ageClock.tick - age;
const newborn = (): Life => ({born: system.currentTick, zero: ageClock.tick});

function restored(entity: Entity): Life | undefined {
  const saved = savedProperty(entity, ageProperty);
  if (saved === undefined) return;
  const [native, age, managed] = JSON.parse(saved) as [number | null, number | null, boolean];
  return {
    born: native === null ? -Infinity : system.currentTick - native, zero: age === null ? undefined : zeroFor(age),
    ...(managed && {written: true}),
  };
}
function encoded(life: Life): string {
  const native = system.currentTick - life.born;
  return JSON.stringify([Number.isFinite(native) ? native : null, ageOf(life) ?? null, life.written === true]);
}
function save(entity: Entity, life: Life): void { entity.setDynamicProperty(ageProperty, encoded(life)); }
/** An item is created before its spawn event, so one that is not tracked yet is new. */
function lifeOf(entity: Entity): Life {
  let life = lives.get(entity.id);
  if (!life) lives.set(entity.id, life = restored(entity) ?? newborn());
  return life;
}

/** Count the age of an item from the tick that summoned it, not from its spawn event. */
export function startItemAge(entity: Entity): void { lifeOf(entity); }

export function readItemAge(entity: Entity): FieldRead {
  const age = ageOf(lifeOf(entity));
  return age === undefined
    ? {error: "unsupported entity NBT: Age: the item was dropped before the runtime could count its age", writable: true}
    : {value: nbt.short(age)};
}

export function writeItemAge(entity: Entity, value: number): void {
  const life = lifeOf(entity);
  life.zero = zeroFor(value << 16 >> 16);
  life.written = true;
  if (life.zero === frozen) separate(entity.id);
  save(entity, life);
}

/** Replace an item by one with this stack whose Bedrock clock starts again. Everything but the entity ID stays. */
function respawn(item: Entity, life: Life, stack: ItemStack, scores: RuntimeState["scores"]): void {
  const apart = staysApart({age: ageOf(life), pickupDelay: pickupDelay(item)});
  const copy = item.dimension.spawnItem(apart ? marked(stack) : unmarked(stack), item.location);
  try {
    copy.clearVelocity();
    copy.applyImpulse(item.getVelocity());
    copy.setRotation(item.getRotation());
    copy.nameTag = item.nameTag;
    for (const tag of item.getTags()) copy.addTag(tag);
    settleCustomData(item);
    for (const id of item.getDynamicPropertyIds()) copy.setDynamicProperty(id, item.getDynamicProperty(id));
    copyLift(item, copy);
    const delay = pickupDelay(item);
    if (delay !== undefined) setPickupDelay(copy, delay);
    moveScores(item.id, boardScores(item), copy, scores);
    copyFire(item, copy);
    const next: Life = {...life, born: system.currentTick};
    lives.set(copy.id, next);
    save(copy, next);
    if (apart) separated.add(copy.id);
    separating.delete(copy.id);
  } catch (error) {
    lives.delete(copy.id);
    separated.delete(copy.id);
    copy.remove();
    throw error;
  }
  lives.delete(item.id);
  pickupDelays.delete(item.id);
  separated.delete(item.id);
  markReplaced(item.id, copy);
  item.remove();
}

/**
 * Write the stack of a dropped item (#1353). Bedrock cannot change it in place, so an equal entity with the new stack takes over.
 * Java removes an item without a stack.
 */
export function writeItemStack(item: Entity, stack: ItemStack | undefined, scores: RuntimeState["scores"]): void {
  if (!stack) { item.remove(); return; }
  const life = lifeOf(item);
  // Bedrock's clock starts again, so the runtime must end the item at Java's age.
  respawn(item, life.zero === undefined ? life : {...life, written: true}, stack, scores);
}

/** Runs after `ageClock` advanced at the end of a runtime tick. An item survives the tick that wrote its age, as in Java. */
export function tickItems(session: RuntimeSession): void {
  for (const id of [...separating]) {
    const result = attempt(() => separateItem(id, session.state.scores));
    if (!result.ok) console.warn(`[je2be] PickupDelay: could not keep a dropped item apart: ${result.error.message}`);
  }
  separating.clear();
  for (const [id, life] of [...lives]) {
    const native = system.currentTick - life.born, age = ageOf(life);
    const ends = life.written && age !== undefined && age >= lifetime;
    const renew = !ends && life.written && age !== undefined && age < native && native >= lifetime - respawnMargin;
    if (!ends && !renew && (ageClock.tick - (Number(life.zero) || 0)) % saveInterval !== 0) continue;
    const result = attempt(() => {
      const item = world.getEntity(id);
      if (!item?.isValid) return;
      if (ends) item.remove();
      else if (renew) respawn(item, life, droppedStack(item)!, session.state.scores);
      else save(item, life);
    });
    // The next tick tries again: nothing here may stop the runtime.
    if (!result.ok && !life.failed) {
      console.warn(`[je2be] Age: could not update a dropped item: ${result.error.message}`);
      life.failed = true;
    }
  }
}

export function trackDroppedItems(): void {
  trackMarkedPickups();
  world.afterEvents.entitySpawn.subscribe(({entity, cause}) => {
    if (!entity.isValid || !isItem(entity) || lives.has(entity.id)) return;
    lives.set(entity.id, restored(entity) ?? (cause === EntityInitializationCause.Loaded ? {born: -Infinity, zero: undefined} : newborn()));
  });
  // Counters saved before a restart continue when the item loads.
  world.afterEvents.entityLoad.subscribe(({entity}) => {
    if (!entity.isValid || !isItem(entity)) return;
    pickupDelay(entity);
    if (!lives.has(entity.id)) lives.set(entity.id, restored(entity) ?? {born: -Infinity, zero: undefined});
    if (staysApart({age: ageOf(lifeOf(entity)), pickupDelay: pickupDelay(entity)})) separate(entity.id);
  });
  // Raised for unloading and for stopping the server.
  world.beforeEvents.entityRemove.subscribe(({removedEntity}) => {
    const life = lives.get(removedEntity.id), delay = pickupDelays.get(removedEntity.id);
    if (separated.has(removedEntity.id)) {
      const {dimension, location} = removedEntity;
      system.run(() => settleHoppers(dimension, location));
    }
    if (life) saveLeaving(removedEntity, ageProperty, encoded(life));
    if (delay !== undefined) saveLeaving(removedEntity, pickupProperty, delay);
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => {
    pickupDelays.delete(removedEntityId);
    lives.delete(removedEntityId);
    separated.delete(removedEntityId);
    separating.delete(removedEntityId);
  });
  system.runInterval(() => {
    for (const [id, delay] of pickupDelays) {
      if (delay <= 0 || delay === neverPickup) continue;
      pickupDelays.set(id, delay - 1);
      if (delay === 1 || delay % 20 === 0) world.getEntity(id)?.setDynamicProperty(pickupProperty, delay - 1);
    }
  }, 1);
}
