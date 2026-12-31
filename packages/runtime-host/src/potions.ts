import { system, world, type Dimension, type Entity, type Vector3 } from "@minecraft/server";
import {
  newestPotionRules, sharedDuration, SPLASH_MINIMUM, splashShare,
  type PotionEffect, type PotionRules,
} from "@je2be/core/host";
import { affectedByPotions, startCloud } from "./clouds.ts";
import { dispensedPotion, watchDispensers } from "./dispensers.ts";
import { attempt } from "./host-result.ts";
import { customEffects, givePotionEffects, lingeringPotion as lingering, thrownPotions as thrownTypes } from "./potion-effects.ts";
import { runtimeEntity } from "./runtime-entity.ts";

// Effects of a map's own on potions (#1790). Bedrock throws and drinks the potion with its own type, and the runtime adds the
// custom effects of the stack. A dispenser shoots without naming the stack, which dispensers.ts finds out (#1805).

let rules: PotionRules = newestPotionRules;
export const setPotionRules = (of: PotionRules | undefined): void => { rules = of ?? newestPotionRules; };

interface Thrown { effects: PotionEffect[]; lingers: boolean; last: Vector3; missed: number }
/** The effects of a summoned potion (#1213). */
const summonedProperty = "je2be:potion";
/** Potions in the air, by projectile. */
const thrown = new Map<string, Thrown>();
/** What appeared in this tick: the last potion of each thrower, and the clouds of broken potions. */
let fresh: {tick: number; potions: Map<string, Entity>; clouds: Entity[]} = {tick: -1, potions: new Map(), clouds: []};
function appeared() {
  if (fresh.tick !== system.currentTick) fresh = {tick: system.currentTick, potions: new Map(), clouds: []};
  return fresh;
}

function splash(dimension: Dimension, at: Vector3, effects: readonly PotionEffect[], hit: Entity | undefined, source: Entity | undefined): void {
  // The search is by distance from the feet, which can be far below a tall mob's top.
  for (const target of dimension.getEntities({location: at, maxDistance: 20})) {
    if (!affectedByPotions(target)) continue;
    const {position, boundingBox} = runtimeEntity(target, dimension.id);
    const share = splashShare(rules, [at.x, at.y, at.z], {position, boundingBox: boundingBox!}, target.id === hit?.id);
    if (!share) continue;
    givePotionEffects(target, effects, share, ticks => {
      const left = sharedDuration(ticks, share);
      return left >= 0 && left < SPLASH_MINIMUM ? 0 : left;
    }, source);
  }
}

/** Java's cloud of a lingering potion, on the one that Bedrock made for the potion's type where it hit. */
function linger(at: Vector3, place: Vector3, effects: readonly PotionEffect[]): void {
  const away = ({location: {x, y, z}}: Entity) => Math.hypot(x - at.x, y - at.y, z - at.z);
  const [cloud] = appeared().clouds.filter(entity => entity.isValid && away(entity) < 2).sort((a, b) => away(a) - away(b));
  if (!cloud) throw Error("Bedrock made no cloud");
  // Java makes none for a potion without effects.
  if (!effects.length) return cloud.remove();
  // Bedrock puts it in the middle of a block.
  cloud.teleport(place);
  startCloud(cloud, {age: 0, duration: 600, wait: 10, radius: 3, radiusPerTick: -0.005, radiusOnUse: -0.5, durationOnUse: 0, reapply: 20,
    effects: effects.map(effect => ({...effect, duration: effect.duration === -1 ? -1 : Math.floor(effect.duration * rules.cloudScale)}))});
}

const reported = (what: string, run: () => void): void => {
  const result = attempt(run);
  if (!result.ok) console.warn(`[je2be] ${what}: ${result.error.message}`);
};

/** A dispenser's potion that broke in its first tick, of which no valid entity was seen. */
function shotAt(dimension: Dimension, location: Vector3): Thrown | undefined {
  const shot = dispensedPotion(dimension.id, location);
  return shot?.effects.length ? {effects: shot.effects, lingers: shot.type === lingering, last: shot.from, missed: 0} : undefined;
}

function land(projectile: Entity, dimension: Dimension, location: Vector3, source: Entity | undefined, hit?: () => Entity | undefined): void {
  // Bedrock has removed the projectile, but still tells its ID.
  const potion = thrown.get(projectile.id) ?? shotAt(dimension, location);
  if (!potion) return;
  thrown.delete(projectile.id);
  reported("thrown potion", () => {
    if (potion.lingers) linger(location, rules.cloud === "feet" && hit?.()?.location || location, potion.effects);
    else splash(dimension, rules.impact === "start" ? potion.last : location, potion.effects, hit?.(), source);
  });
}

/** Follow the potions in the air. Runs before Bedrock tells of the hits of the tick, so the last place is the one before the hit. */
export function tickPotions(): void {
  watchDispensers();
  for (const [id, potion] of thrown) {
    const entity = world.getEntity(id);
    if (entity?.isValid) { potion.last = entity.location; potion.missed = 0; }
    else if (++potion.missed > 2) thrown.delete(id);
  }
}

/** Follow a summoned potion, whose effects no stack tells. */
export function startPotion(entity: Entity, effects: PotionEffect[]): void {
  entity.setDynamicProperty(summonedProperty, JSON.stringify(effects));
  thrown.set(entity.id, {effects, lingers: entity.typeId === lingering, last: entity.location, missed: 0});
}

export function trackPotions(): void {
  world.afterEvents.entityLoad.subscribe(({entity}) => {
    const saved = entity.isValid && thrownTypes.has(entity.typeId) ? entity.getDynamicProperty(summonedProperty) : undefined;
    if (typeof saved === "string") startPotion(entity, JSON.parse(saved) as PotionEffect[]);
  });
  world.afterEvents.entitySpawn.subscribe(({entity}) => {
    if (!entity.isValid) return;
    if (entity.typeId === "minecraft:area_effect_cloud") appeared().clouds.push(entity);
    if (!thrownTypes.has(entity.typeId)) return;
    const owner = entity.getComponent("minecraft:projectile")?.owner;
    if (owner) return void appeared().potions.set(owner.id, entity);
    const shot = thrown.has(entity.id) ? undefined : dispensedPotion(entity.dimension.id, entity.location, entity.typeId);
    if (shot?.effects.length) thrown.set(entity.id, {effects: shot.effects, lingers: entity.typeId === lingering, last: entity.location, missed: 0});
  });
  // Bedrock tells of the projectile first, and of the stack in the same tick.
  world.afterEvents.itemUse.subscribe(({source, itemStack}) => {
    if (!thrownTypes.has(itemStack.typeId)) return;
    const potion = appeared().potions.get(source.id);
    if (!potion?.isValid || potion.typeId !== itemStack.typeId) return;
    const effects = customEffects(itemStack);
    if (effects.length) thrown.set(potion.id, {effects, lingers: itemStack.typeId === lingering, last: potion.location, missed: 0});
  });
  world.afterEvents.projectileHitBlock.subscribe(({projectile, dimension, location, source}) => land(projectile, dimension, location, source));
  world.afterEvents.projectileHitEntity.subscribe(event => land(event.projectile, event.dimension, event.location, event.source, () => event.getEntityHit().entity));
  world.afterEvents.itemCompleteUse.subscribe(({source, itemStack}) => {
    if (itemStack.typeId === "minecraft:potion") reported("potion", () => givePotionEffects(source, customEffects(itemStack), 1, ticks => sharedDuration(ticks, 1), source));
  });
}
