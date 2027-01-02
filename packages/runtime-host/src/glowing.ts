import { elapseLayers, type EffectLayers } from "@je2be/core/host";
import { EntityHealCause, EntityInitializationCause, system, world, type Entity } from "@minecraft/server";
import { ageClock } from "./age-clock.ts";
import { ownBoost } from "./attributes.ts";
import { hasVirtualInvisibility } from "./entity-nbt.ts";
import { attempt } from "./host-result.ts";
import { savedProperty, saveLeaving } from "./leaving.ts";

// The glowing effect of Java, which Bedrock does not have (#2204): who has it, and for how long. Nothing shows it.

const property = "je2be:glowing";
/** A crash loses at most this much of the time. Unloading and stopping save it exactly. */
const saveInterval = 200;
const none: EffectLayers = [];

interface Glow {
  /** The effect at the `ageClock` tick `at`. Empty once it was cleared, until that is saved. */
  layers: EffectLayers;
  at: number;
  /** The `ageClock` tick at which it is over, or Infinity. */
  end: number;
  /** Not written to the entity yet: a command callback cannot write there. */
  unsaved: boolean;
}
const glows = new Map<string, Glow>();

const glowOf = (layers: EffectLayers, unsaved: boolean): Glow => {
  let end = ageClock.tick;
  for (const {duration} of layers) end = duration < 0 ? Infinity : Math.max(end, ageClock.tick + duration);
  return {layers, at: ageClock.tick, end, unsaved};
};
const layersOf = ({layers, at}: Glow): EffectLayers => elapseLayers(layers, ageClock.tick - at);
const encoded = (layers: EffectLayers): string | undefined =>
  layers.length ? JSON.stringify(layers.map(({amplifier, duration, visible}) => [amplifier, duration, visible])) : undefined;

/** The glow saved on an entity that came back. */
function load(entity: Entity): void {
  if (glows.has(entity.id)) return;
  const saved = savedProperty(entity, property);
  if (saved === undefined) return;
  const layers = (JSON.parse(saved) as [number, number, boolean][]).map(([amplifier, duration, visible]) => ({amplifier, duration, visible}));
  glows.set(entity.id, glowOf(layers, false));
}

export function readGlowing(id: string): EffectLayers {
  const glow = glows.get(id);
  return glow ? layersOf(glow) : none;
}
export function writeGlowing(id: string, layers: EffectLayers): void { glows.set(id, glowOf(layers, true)); }
export function anyGlowing(): boolean { return glows.size > 0; }

/** Whether Java would have one of the effects that Bedrock has on the entity: two of them stand for something else there. */
export const hasJavaEffect = (entity: Entity): boolean => entity.getEffects().some(({typeId}) => {
  const type = typeId.replace(/^minecraft:/, "");
  return !(type === "invisibility" && hasVirtualInvisibility(entity) || type === "health_boost" && ownBoost(entity));
});

/** Runs after `ageClock` advanced at the end of a runtime tick. */
export function tickGlowing(): void {
  for (const [id, glow] of glows) {
    const over = !glow.layers.length || ageClock.tick >= glow.end;
    if (!over && !glow.unsaved && (ageClock.tick - glow.at) % saveInterval !== 0) continue;
    const layers = over ? none : layersOf(glow);
    const result = attempt(() => {
      const entity = world.getEntity(id);
      if (entity?.isValid) entity.setDynamicProperty(property, encoded(layers));
    });
    // Nothing here may stop the runtime. The time goes on without being saved.
    if (!result.ok) console.warn(`[je2be] glowing: could not save the effect of an entity: ${result.error.message}`);
    glow.unsaved = false;
    if (!layers.length) glows.delete(id);
  }
}

/** All effects of an entity end, by a drink of milk, a totem of undying or with the player who died. */
function clear({id}: Entity): void { if (glows.has(id)) writeGlowing(id, none); }

/** Glowing entities that left in the tick `leftAt`. What one of them turned into appears in the same tick, without any link to it. */
const left: {typeId: string; dimension: string; location: Entity["location"]; layers: EffectLayers}[] = [];
let leftAt = -1;
function remember(entity: Entity, layers: EffectLayers): void {
  if (leftAt !== system.currentTick) left.length = 0;
  leftAt = system.currentTick;
  left.push({typeId: entity.typeId, dimension: entity.dimension.id, location: entity.location, layers});
}
const splits = new Set(["minecraft:slime", "minecraft:magma_cube", "minecraft:sulfur_cube"]);
/**
 * A mob that turned into another one, or a part of a slime or cube, takes over the effect that acts. Java loses what it hides (#2256).
 * Bedrock puts the new mob exactly where the old one was, and the parts of a slime up to half a block away on each axis.
 * The cause is `Event` for a mob that gets an event of its own with the change, such as a drowned.
 */
function inherit(entity: Entity, cause: EntityInitializationCause): void {
  if (!left.length || leftAt !== system.currentTick) return;
  const part = cause === EntityInitializationCause.Born && splits.has(entity.typeId);
  if (!part && cause !== EntityInitializationCause.Transformed && cause !== EntityInitializationCause.Event) return;
  const {dimension: {id}, location: {x, y, z}} = entity, reach = part ? 1 : 0.01;
  const from = left.find(({typeId, dimension, location: at}) => dimension === id && part === (typeId === entity.typeId)
    && Math.max(Math.abs(at.x - x), Math.abs(at.y - y), Math.abs(at.z - z)) <= reach);
  if (from) writeGlowing(entity.id, from.layers.slice(0, 1));
}

export function trackGlowing(): void {
  world.afterEvents.entityLoad.subscribe(({entity}) => { attempt(() => { if (entity.isValid) load(entity); }); });
  world.afterEvents.worldLoad.subscribe(() => {
    for (const id of ["overworld", "nether", "the_end"]) for (const entity of world.getDimension(id).getEntities()) attempt(() => load(entity));
  });
  world.afterEvents.playerSpawn.subscribe(({player, initialSpawn}) => {
    attempt(() => load(player));
    // Java makes a new player without effects.
    if (!initialSpawn) clear(player);
  });
  world.afterEvents.itemCompleteUse.subscribe(({source, itemStack}) => { if (itemStack.typeId === "minecraft:milk_bucket") clear(source); });
  // Before the totem gives its own effects, and before the next command of a function that used it up.
  world.beforeEvents.entityHeal.subscribe(({healedEntity, healSource}) => { if (healSource.cause === EntityHealCause.TotemOfUndying) clear(healedEntity); });
  world.afterEvents.entitySpawn.subscribe(({entity, cause}) => { attempt(() => { if (entity.isValid) inherit(entity, cause); }); });
  const leave = (entity: Entity): void => {
    const glow = glows.get(entity.id);
    if (!glow) return;
    const layers = layersOf(glow);
    if (layers.length) attempt(() => remember(entity, layers));
    // What was cleared in this tick is saved as over.
    saveLeaving(entity, property, encoded(layers) ?? "[]");
  };
  world.beforeEvents.entityRemove.subscribe(({removedEntity}) => leave(removedEntity));
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => {
    // One that changed its dimension keeps its ID.
    const found = attempt(() => world.getEntity(removedEntityId));
    if (!found.ok || !found.value) glows.delete(removedEntityId);
  });
  // Written to the player alone: no chunk tells when a copy in the world is not needed any more.
  world.beforeEvents.playerLeave.subscribe(({player}) => {
    const glow = glows.get(player.id);
    if (glow) attempt(() => player.setDynamicProperty(property, encoded(layersOf(glow))));
  });
}
