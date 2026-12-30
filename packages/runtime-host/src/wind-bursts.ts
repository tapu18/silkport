import { system, world, type Dimension, type Entity, type Vector3 } from "@minecraft/server";
import { BURST_OFFSET, burstPush, burstSamples, type WindBurstRules } from "@je2be/core/host";
import { attempt } from "./host-result.ts";

// Dropped items near the burst of a wind charge (#1747). Bedrock pushes them by numbers of its own, so the runtime puts back the
// velocity they had and adds the push of the Java version of the world, which is none in the newest versions.

let rules: WindBurstRules | undefined;
export const setWindBurstRules = (of: WindBurstRules | undefined): void => { rules = of; };

/** The charges, and farther than Bedrock's bursts of them reach. */
const breeze = "minecraft:breeze_wind_charge_projectile", charges = new Map([["minecraft:wind_charge_projectile", 3], [breeze, 8]]);
/** Where the charges in the air were before the current tick moved them. Followed only for versions that push items. */
const flying = new Map<string, Vector3>();

/** An item near bursts. Those of the same tick share it, because the later ones see what Bedrock added for the first. */
interface Near { entity: Entity; velocity: Vector3 }
interface Burst { tick: number; breeze: boolean; dimension: Dimension; from: Vector3; items: Near[] }
/** Bursts whose push has yet to be replaced, by charge. */
const bursts = new Map<string, Burst>();

const vector = (x: number, y: number, z: number): Vector3 => ({x, y, z});
/** Java sees along the surface of a floor, which would stop Bedrock's ray. */
const above = 0.001;
const axisOf = {Up: "y", Down: "y", North: "z", South: "z", West: "x", East: "x"} as const;

/** Bedrock's `maxDistance` can drop a block that the ray enters just before its end, so the ray goes on and the hit is measured here. */
function sees(dimension: Dimension, from: Vector3, to: Vector3): boolean {
  const start = vector(from.x, from.y + above, from.z), way = vector(to.x - from.x, to.y - from.y, to.z - from.z);
  const length = Math.hypot(way.x, way.y, way.z);
  if (length <= above) return true;
  const hit = dimension.getBlockFromRay(start, way, {maxDistance: length + 2});
  if (!hit) return true;
  // Only the two axes along the face tell the point: the third is 0 on either side of the block.
  const across = axisOf[hit.face], [along] = (["x", "y", "z"] as const).filter(axis => axis !== across).sort((a, b) => Math.abs(way[b]) - Math.abs(way[a]));
  const reached = Math.abs(way[along!]) > 0.01 ? (hit.block.location[along!] + hit.faceLocation[along!] - start[along!]) / way[along!]
    : (hit.block.location[across] + (way[across] < 0 ? 1 : 0) - start[across]) / way[across];
  return reached >= 1 - above;
}

function settle(id: string, hit?: Vector3): void {
  const burst = bursts.get(id);
  if (!burst) return;
  bursts.delete(id);
  const {dimension, items} = burst, from = rules?.origin === "hit" && hit || burst.from;
  const [least, most] = rules ? burst.breeze ? rules.breeze : rules.power : [0, 0], power = least + Math.random() * (most - least);
  for (const near of items) {
    const {entity, velocity} = near;
    const result = attempt(() => {
      if (!entity.isValid) return;
      const {x, y, z} = entity.location;
      let push = [0, 0, 0];
      if (rules) {
        const samples = burstSamples([x, y, z]), seen = samples.filter(([x, y, z]) => sees(dimension, from, vector(x, y, z))).length;
        push = burstPush([from.x, from.y, from.z], [x, y, z], power, burst.breeze ? 1 : rules.scale, seen / samples.length);
      }
      near.velocity = vector(velocity.x + push[0]!, velocity.y + push[1]!, velocity.z + push[2]!);
      entity.clearVelocity();
      entity.applyImpulse(near.velocity);
    });
    if (!result.ok) console.warn(`[je2be] wind burst: ${result.error.message}`);
  }
}

/** Follow the charges in the air. Runs before Bedrock moves them, so the place is the one before the hit. */
export function tickWindBursts(): void {
  // The hit comes after this in the same tick. Without one, something else set the charge off.
  for (const [id, {tick}] of [...bursts]) if (rules?.origin !== "hit" || system.currentTick - tick > 1) settle(id);
  for (const id of flying.keys()) {
    const entity = world.getEntity(id);
    if (entity?.isValid) flying.set(id, entity.location);
    else flying.delete(id);
  }
}

export function trackWindBursts(): void {
  const follow = ({entity}: {entity: Entity}) => { if (rules && entity.isValid && charges.has(entity.typeId)) flying.set(entity.id, entity.location); };
  world.afterEvents.entitySpawn.subscribe(follow);
  world.afterEvents.entityLoad.subscribe(follow);
  world.beforeEvents.explosion.subscribe(event => {
    const {source, dimension} = event;
    const least = source && charges.get(source.typeId);
    if (event.cancel || !source || !least) return;
    const from = flying.get(source.id) ?? source.location, ofBreeze = source.typeId === breeze, reach = Math.max(least, rules ? 2 * (ofBreeze ? rules.breeze : rules.power)[1] + 1 : 0);
    const known = new Map([...bursts.values()].filter(({tick}) => tick === system.currentTick).flatMap(({items}) => items.map(near => [near.entity.id, near])));
    const items = dimension.getEntities({type: "minecraft:item", location: source.location, maxDistance: reach}).map((entity): Near => known.get(entity.id) ?? {entity, velocity: entity.getVelocity()});
    flying.delete(source.id);
    if (items.length) bursts.set(source.id, {tick: system.currentTick, breeze: ofBreeze, dimension, from, items});
  });
  // Bedrock has removed the charge, but still tells its ID.
  world.afterEvents.projectileHitBlock.subscribe(event => {
    const {projectile, location: {x, y, z}} = event;
    if (!bursts.has(projectile.id)) return;
    const off = {Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], West: [-1, 0, 0], East: [1, 0, 0]}[event.getBlockHit().face]!;
    settle(projectile.id, vector(x + off[0]! * BURST_OFFSET, y + off[1]! * BURST_OFFSET, z + off[2]! * BURST_OFFSET));
  });
  world.afterEvents.projectileHitEntity.subscribe(({projectile}) => settle(projectile.id));
}
