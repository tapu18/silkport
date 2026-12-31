import { system, world, type Dimension, type Entity, type Player, type Vector3 } from "@minecraft/server";
import { BURST_OFFSET, burstPush, burstSamples, itemTarget, newestWindBurstRules, type BurstTarget, type Position, type WindBurstRules } from "@je2be/core/host";
import { javaEyeHeight } from "./eye-height.ts";
import { attempt } from "./host-result.ts";
import { isStopped } from "./no-ai.ts";
import { versionRules } from "./version-rules.ts";

// What is near the burst of a wind charge: dropped items (#1747), mobs and players (#1968). Bedrock pushes them by numbers of its
// own, so the runtime puts back the velocity they had and adds the push of the Java version of the world.

const worldRules = (): WindBurstRules => versionRules.windBurstRules ?? newestWindBurstRules;
/** The newest versions leave dropped items and armor stands. */
const spares = (): boolean => !versionRules.windBurstRules;

/** The charges, and farther than Bedrock's bursts of them reach. Large mobs are reached from farther than their middle. */
const breeze = "minecraft:breeze_wind_charge_projectile", charges = new Map([["minecraft:wind_charge_projectile", 5], [breeze, 10]]);
/** Where the charges in the air were before the current tick moved them. */
const flying = new Map<string, Vector3>();
/** What each charge hit, which Bedrock tells just before the burst. */
const struck = new Map<string, string>();

const isItem = (entity: Entity) => entity.typeId === "minecraft:item";
/** Whether the burst moves the entity by the rules here. The pack's stand-ins resist it. */
function pushed(entity: Entity, charge: string): boolean {
  if (isItem(entity)) return true;
  if (entity.typeId.startsWith("je2be:") || !entity.getComponent("minecraft:health") || entity.getComponent("minecraft:riding")) return false;
  // Bedrock pushes players as Java does since 1.21, and a real one moves by itself.
  if (entity.typeId === "minecraft:player") return worldRules().origin === "start";
  // The hit itself throws a mob too, in the same velocity. That stays Bedrock's, except for a mob that cannot move.
  return struck.get(charge) !== entity.id || isStopped(entity);
}
/** Java moves neither mobs with `NoAI` nor players who fly. */
const stays = (entity: Entity) => spares() && (isItem(entity) || entity.typeId === "minecraft:armor_stand")
  || (entity.typeId === "minecraft:player" ? (entity as Player).isFlying : isStopped(entity));

function targetOf(entity: Entity): BurstTarget {
  const {x, y, z} = entity.location;
  if (isItem(entity)) return itemTarget([x, y, z]);
  const {center, extent} = entity.getAABB();
  return {min: [center.x - extent.x, center.y - extent.y, center.z - extent.z], max: [center.x + extent.x, center.y + extent.y, center.z + extent.z], eyes: javaEyeHeight(entity)};
}

/** What Java's gravity leaves in the velocity of a mob or a player on the ground, where Bedrock tells 0. It takes that much off the push. */
const GROUNDED = -0.0784;
function velocityOf(entity: Entity): Vector3 {
  const {x, y, z} = entity.getVelocity();
  return vector(x, !isItem(entity) && entity.isOnGround && y === 0 && !stays(entity) ? GROUNDED : y, z);
}

/** An entity near bursts. Those of the same tick share it, because the later ones see what Bedrock added for the first. */
interface Near { entity: Entity; velocity: Vector3 }
interface Burst { tick: number; breeze: boolean; dimension: Dimension; from: Vector3; near: Near[] }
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
  const {dimension} = burst, from = worldRules().origin === "hit" && hit || burst.from, start: Position = [from.x, from.y, from.z];
  const [least, most] = burst.breeze ? worldRules().breeze : worldRules().power, power = least + Math.random() * (most - least), scale = burst.breeze ? 1 : worldRules().scale;
  for (const near of burst.near) {
    const {entity, velocity} = near;
    const result = attempt(() => {
      if (!entity.isValid) return;
      const {x, y, z} = entity.location;
      let push: Position = [0, 0, 0];
      if (!stays(entity)) {
        const target = targetOf(entity);
        push = burstPush(start, [x, y, z], target.eyes, power, scale, 1);
        if (push.some(Boolean)) {
          const samples = burstSamples(target), seen = samples.filter(([x, y, z]) => sees(dimension, from, vector(x, y, z))).length / samples.length;
          push = [push[0] * seen, push[1] * seen, push[2] * seen];
        }
      }
      near.velocity = vector(velocity.x + push[0], velocity.y + push[1], velocity.z + push[2]);
      entity.clearVelocity();
      entity.applyImpulse(near.velocity);
    });
    if (!result.ok) console.warn(`[je2be] wind burst: ${result.error.message}`);
  }
}

/** Follow the charges in the air. Runs before Bedrock moves them, so the place is the one before the hit. */
export function tickWindBursts(): void {
  // The hit comes after this in the same tick. Without one, something else set the charge off.
  for (const [id, {tick}] of [...bursts]) if (worldRules().origin !== "hit" || system.currentTick - tick > 1) settle(id);
  for (const id of flying.keys()) {
    const entity = world.getEntity(id);
    if (entity?.isValid) flying.set(id, entity.location);
    else flying.delete(id);
  }
}

export function trackWindBursts(): void {
  const follow = ({entity}: {entity: Entity}) => { if (entity.isValid && charges.has(entity.typeId)) flying.set(entity.id, entity.location); };
  world.afterEvents.entitySpawn.subscribe(follow);
  world.afterEvents.entityLoad.subscribe(follow);
  // Registered after the listeners that cancel a hit, which then does not throw.
  world.beforeEvents.entityHurt.subscribe(({cancel, hurtEntity, damageSource: {damagingProjectile}}) => {
    if (!cancel && damagingProjectile && charges.has(damagingProjectile.typeId)) struck.set(damagingProjectile.id, hurtEntity.id);
  });
  world.beforeEvents.explosion.subscribe(event => {
    const {source, dimension} = event;
    const least = source && charges.get(source.typeId);
    if (event.cancel || !source || !least) return;
    const from = flying.get(source.id) ?? source.location, ofBreeze = source.typeId === breeze, reach = Math.max(least, 2 * (ofBreeze ? worldRules().breeze : worldRules().power)[1] + 1);
    const known = new Map([...bursts.values()].filter(({tick}) => tick === system.currentTick).flatMap(({near}) => near.map(one => [one.entity.id, one])));
    const near = dimension.getEntities({location: source.location, maxDistance: reach}).filter(entity => pushed(entity, source.id))
      .map((entity): Near => known.get(entity.id) ?? {entity, velocity: velocityOf(entity)});
    flying.delete(source.id);
    struck.delete(source.id);
    if (near.length) bursts.set(source.id, {tick: system.currentTick, breeze: ofBreeze, dimension, from, near});
  });
  // Bedrock has removed the charge, but still tells its ID.
  world.afterEvents.projectileHitBlock.subscribe(event => {
    const {projectile, location: {x, y, z}} = event;
    if (!bursts.has(projectile.id)) return;
    const off = {Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], West: [-1, 0, 0], East: [1, 0, 0]}[event.getBlockHit().face]!;
    settle(projectile.id, vector(x + off[0]! * BURST_OFFSET, y + off[1]! * BURST_OFFSET, z + off[2]! * BURST_OFFSET));
  });
  world.afterEvents.projectileHitEntity.subscribe(({projectile, location}) => settle(projectile.id, spares() ? location : undefined));
}
