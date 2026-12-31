import { system, world, type Entity } from "@minecraft/server";
import type { Position } from "@je2be/core/host";
import { savedProperty, saveLeaving } from "./leaving.ts";

// Summoned projectiles that Bedrock moves by other rules than Java (#1213, poc/summon-projectiles): it moves a potion before
// gravity instead of after, does not slow a pearl or spit, and steers an eye of ender to a place of its own. So the runtime
// gives each of them the velocity of Java's next move in every tick. Projectiles that players and mobs throw stay with Bedrock.

const property = "je2be:flight";
/** `keep` is the part of the motion that a tick leaves. `first`: Java changes the motion before it moves the entity. */
const laws: Record<string, {pull: number; keep: number; first: boolean; /** Ticks until Java ends it. */ life?: number}> = {
  "minecraft:ender_pearl": {pull: 0.03, keep: 0.99, first: true},
  "minecraft:lingering_potion": {pull: 0.05, keep: 0.99, first: true}, "minecraft:splash_potion": {pull: 0.05, keep: 0.99, first: true},
  "minecraft:llama_spit": {pull: 0.06, keep: 0.99, first: false},
  "minecraft:eye_of_ender_signal": {pull: 0, keep: 1, first: false, life: 81},
};
/** `motion` is Java's at the commands of the current tick, and `next` after the move of the tick. */
interface Flight { motion: Position; next: Position; age: number; tick: number }
const flights = new Map<string, Flight>();

export const flies = (entity: Entity): boolean => flights.has(entity.id);
export const flightMotion = (entity: Entity): Position | undefined => flights.get(entity.id)?.motion;

const encoded = ({next, age}: Flight) => JSON.stringify([next, age]);
export function startFlight(entity: Entity): void {
  if (!Object.hasOwn(laws, entity.typeId)) return;
  const flight: Flight = {motion: [0, 0, 0], next: [0, 0, 0], age: 0, tick: system.currentTick};
  entity.setDynamicProperty(property, encoded(flight));
  flights.set(entity.id, flight);
}

/** Take a new motion for the tick, and return the velocity that moves the entity as Java does. */
export function aimFlight(entity: Entity, motion: Position, noGravity: boolean): Position | undefined {
  const flight = flights.get(entity.id), law = laws[entity.typeId];
  if (!flight || !law) return;
  const {keep, first} = law, pull = noGravity ? 0 : law.pull, [x, y, z] = motion;
  flight.motion = motion;
  flight.next = first ? [x * keep, (y - pull) * keep, z * keep] : [x * keep, y * keep - pull, z * keep];
  return first ? flight.next : motion;
}

/** Before the commands of a tick. */
export function stepFlights(noGravity: (entity: Entity) => boolean): void {
  for (const [id, flight] of flights) {
    if (flight.tick === system.currentTick) continue;
    const entity = world.getEntity(id);
    if (!entity?.isValid) continue;
    flight.tick = system.currentTick;
    if (++flight.age >= (laws[entity.typeId]?.life ?? Infinity)) { flights.delete(id); entity.remove(); continue; }
    if (entity.isInWater) {
      // Bedrock slows it.
      const {x, y, z} = entity.getVelocity();
      flight.motion = flight.next = [x, y, z];
      continue;
    }
    const [x, y, z] = aimFlight(entity, flight.next, noGravity(entity))!;
    entity.clearVelocity();
    entity.applyImpulse({x, y, z});
  }
}

export function trackFlights(): void {
  world.afterEvents.entityLoad.subscribe(({entity}) => {
    const saved = entity.isValid && Object.hasOwn(laws, entity.typeId) && !flights.has(entity.id) ? savedProperty(entity, property) : undefined;
    if (saved === undefined) return;
    const [next, age] = JSON.parse(saved) as [Position, number];
    flights.set(entity.id, {motion: next, next, age, tick: -1});
  });
  world.beforeEvents.entityRemove.subscribe(({removedEntity}) => {
    const flight = flights.get(removedEntity.id);
    if (flight) saveLeaving(removedEntity, property, encoded(flight));
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { flights.delete(removedEntityId); });
}
