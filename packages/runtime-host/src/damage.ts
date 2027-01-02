import { type EntityDamageCause, type EntityDamageSource, GameMode, ItemStack, system, world, type Entity, type Player, type Vector3 } from "@minecraft/server";
import { armorFactor, damageType, defaultBase, ignoresArmor, ignoresResistance, javaEntityType, resistedPart, scaleDamage, unscaleDamage, type DamageRequest, type DamageType, type Difficulty, type ExecutionResult } from "@je2be/core/host";
import { resistedByCommand } from "./damage-statistics.ts";
import { hasVirtualInvisibility } from "./entity-nbt.ts";
import { isDying, markDying, reachInvulnerable } from "./entity-state.ts";
import { killEntity } from "./kill.ts";

// Java's `damage` on Bedrock entities (#962). Measured on both sides by poc/damage: applyDamage gives Java's numbers for
// armor, resistance, absorption and the cooldown once the cause fits; what it leaves out is done here.

/** Ticks after a hit in which only the part of a larger hit counts. The same in both editions. */
const COOLDOWN = 10;
/** `ahead`: Bedrock adds up hits that ignored the cooldown, and would swallow later ones that Java lets through (poc/damage). */
type Hit = {tick: number; amount: number; ahead?: boolean};
const hits = new Map<string, Hit>();
const recentHit = (entity: Entity) => {
  const hit = hits.get(entity.id);
  return hit && system.currentTick - hit.tick < COOLDOWN ? hit : undefined;
};
/** The hit seen while `applyDamage` runs. It returns true even for a hit that the cooldown absorbed, which raises no event. */
let landed: {id: string; event?: {cancel: boolean}; source?: EntityDamageSource; full: boolean} | undefined;
/** Whether the hit an event reports comes from `damageEntity`. */
export const hurtByCommand = (entity: Entity) => landed?.id === entity.id;

/** What the last `damageEntity` did, for the advancements and scores that it changes. `lost`: the health it took. `unseen`: Bedrock reports no such hit. */
export interface CommandHit { victim: Entity; source: EntityDamageSource; type: string; dealt: number; lost: number; fatal: boolean; unseen?: true }
let commandHit: CommandHit | undefined;
/** The hit since the last call. */
export function takeCommandHit(): CommandHit | undefined {
  const hit = commandHit;
  commandHit = undefined;
  return hit;
}

const isPlayer = (entity: Entity): entity is Player => entity.typeId === "minecraft:player";
/** The pack's own types stand for Java entities that are not living, but Bedrock still gives them health. */
const living = (entity: Entity) => !entity.typeId.startsWith("je2be:") && entity.getComponent("minecraft:health") !== undefined;
const untouchable = (player: Player) => [GameMode.Creative, GameMode.Spectator].includes(player.getGameMode());
const fire: ReadonlySet<string> = new Set(["fire", "fireTick", "lava", "magma"]);

const succeed: ExecutionResult = {success: true, result: 1};
const immune: ExecutionResult = {success: false, error: "target is invulnerable to the given damage"};

export function trackDamage(): void {
  world.beforeEvents.entityHurt.subscribe(event => {
    const {id} = event.hurtEntity, full = !recentHit(event.hurtEntity);
    if (landed?.id === id) landed = {id, event, source: event.damageSource, full};
    // `Invulnerable` has already cancelled the event here: its listener comes first (main.ts).
    if (full && !event.cancel) hits.set(id, {tick: system.currentTick, amount: event.damage});
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { hits.delete(removedEntityId); });
}

/** The part of a hit that armor leaves. Worn armor of mobs cannot be read. */
function pastArmor(entity: Entity, cause: string, damage: number): number {
  if (ignoresArmor(cause)) return damage;
  const worn = entity.getComponent("minecraft:equippable");
  return damage * armorFactor(damage, worn?.totalArmor ?? defaultBase(javaEntityType(entity.typeId), "armor") ?? 0, worn?.totalToughness ?? 0);
}
/** How much of the damage resistance takes away, up to 1. */
function resistance(entity: Entity, cause: string): number {
  const effect = ignoresResistance(cause) ? undefined : entity.getEffect("resistance");
  return effect ? resistedPart(effect.amplifier) : 0;
}
/** The part of a hit that armor and resistance leave, for a cause that ignores both. */
const reduced = (entity: Entity, cause: string, damage: number): number => pastArmor(entity, cause, damage) * (1 - resistance(entity, cause));
const fireproof = (entity: Entity) => entity.getEffect("fire_resistance") !== undefined || entity.hasComponent("minecraft:fire_immune");

type Source = {direct?: Entity | undefined; causing?: Entity | undefined; from?: Vector3 | undefined};

/** Horizontal push away from `from`, like Java's knockback of 0.4. */
function push(entity: Entity, from: Vector3): void {
  const {x, z} = entity.location, away = {x: x - from.x, z: z - from.z}, length = Math.hypot(away.x, away.z);
  if (length < 1e-4) return;
  entity.applyKnockback({x: away.x / length * KNOCKBACK, z: away.z / length * KNOCKBACK}, 0.4);
}
/** BDS halves the horizontal strength that `applyKnockback` takes. */
const KNOCKBACK = 0.8;

function hurtLiving(entity: Entity, type: DamageType, {type: id, amount}: DamageRequest, {direct, causing, from}: Source): ExecutionResult {
  const health = entity.getComponent("minecraft:health")!;
  if (health.currentValue <= 0 || isDying(entity.id)) return immune;
  const last = recentHit(entity), player = isPlayer(entity);
  // Bedrock's entity attackers cannot be the pack's stand-ins, which it would take for mobs.
  let attacker = causing && !causing.typeId.startsWith("je2be:") ? causing : undefined;
  const projectile = type.projectile && direct?.getComponent("minecraft:projectile") ? direct : undefined;
  // Bedrock scales the damage of a mob that attacks, but not explosions without one or the projectiles of a mob.
  const mob = player && causing !== undefined && living(causing) && !isPlayer(causing);
  const scaled = player && !type.neverScales && (type.alwaysScales || mob), level = world.getDifficulty().toLowerCase() as Difficulty;
  const dealt = scaled ? scaleDamage(amount, level) : amount;
  if (player) {
    if (dealt === 0) return immune;
    if (untouchable(entity)) {
      if (!type.bypassesInvulnerability) return immune;
      // BDS refuses to hurt these players, whom Java's void damage reaches.
      const before = type.bypassesCooldown ? undefined : last;
      if (before && dealt <= before.amount) return immune;
      hits.set(entity.id, {tick: before?.tick ?? system.currentTick, amount: dealt});
      const lost = reduced(entity, type.cause, dealt - (before?.amount ?? 0));
      health.setCurrentValue(Math.max(0, health.currentValue - lost));
      commandHit = {victim: entity, source: {cause: type.cause as EntityDamageCause, ...(attacker && {damagingEntity: attacker})}, type: id, dealt, lost, fatal: health.currentValue <= 0, unseen: true};
      return succeed;
    }
  }
  // Java accepts this on mobs and changes nothing; BDS refuses it.
  if (amount === 0) {
    if (last && !type.bypassesCooldown) return immune;
    hits.set(entity.id, {tick: system.currentTick, amount});
    return succeed;
  }
  /** Within the cooldown Bedrock would absorb this hit, or count it from a wrong amount. */
  const own = last !== undefined && (type.bypassesCooldown || last.ahead === true);
  const rest = own && !type.bypassesCooldown ? dealt - last.amount : dealt;
  if (rest <= 0 || own && fire.has(type.cause) && fireproof(entity)) return immune;
  let given = own ? reduced(entity, type.cause, rest) : rest;
  const hit: Hit = {tick: last && !type.bypassesCooldown ? last.tick : system.currentTick, amount: dealt, ...(own && {ahead: true})};
  if (given === 0) {
    hits.set(entity.id, hit);
    return succeed;
  }
  if (mob && !projectile) {
    const before = !own && scaled ? amount : unscaleDamage(given, level);
    // A mob does no damage in peaceful, so the hit keeps the damage and loses the attacker.
    if (before === undefined) attacker = undefined;
    else given = before;
  }
  const resisting = resistance(entity, type.cause), resisted = resisting && (own || resisting === 1) ? pastArmor(entity, type.cause, last && !type.bypassesCooldown ? dealt - last.amount : dealt) * resisting : undefined;
  const velocity = entity.getVelocity(), healthBefore = health.currentValue, cause = own ? "override" : type.cause;
  const hurt = () => entity.applyDamage(given, projectile && !own ? {damagingProjectile: projectile, ...(attacker && attacker !== projectile && {damagingEntity: attacker})}
    : {cause: cause as EntityDamageCause, ...(attacker && {damagingEntity: attacker})});
  landed = {id: entity.id, full: false};
  try {
    if (type.bypassesInvulnerability) reachInvulnerable(entity, hurt);
    else hurt();
    const {event, source} = landed, full = landed.full || type.bypassesCooldown === true;
    if (!event || !source || event.cancel) return immune;
    // Bedrock shows none of what resistance took from these hits.
    if (resisted !== undefined) resistedByCommand(entity, resisted);
    commandHit = {victim: entity, source, type: id, dealt, lost: entity.isValid ? healthBefore - health.currentValue : 0, fatal: !entity.isValid || health.currentValue <= 0};
    if (!entity.isValid) return succeed;
    hits.set(entity.id, hit);
    if (health.currentValue <= 0) {
      markDying(entity);
      return succeed;
    }
    const origin = type.noKnockback ? undefined : from ?? direct?.location;
    // Bedrock pushes the target away from the attacker, whatever the type and the position are.
    if (full && (attacker || projectile) && (!origin || from || direct !== (projectile ?? attacker))) {
      entity.clearVelocity();
      if (!isPlayer(entity)) entity.applyImpulse(velocity);
      if (origin) push(entity, origin);
    } else if (full && origin && !attacker && !projectile) push(entity, origin);
    return succeed;
  } finally { landed = undefined; }
}

const standHits = new Map<string, number>();
/** Java breaks an armor stand at once, on a second hit within 5 ticks, or not at all. */
function hurtArmorStand(stand: Entity, type: DamageType, causing: Entity | undefined): ExecutionResult {
  if (type.armorStand === "remove") { stand.remove(); return immune; }
  if (!type.armorStand || hasVirtualInvisibility(stand)) return immune;
  // Bedrock's kill drops what the stand wears, but not the stand.
  if (type.armorStand === "explode") { stand.runCommand("kill @s"); return immune; }
  const mode = causing && isPlayer(causing) ? causing.getGameMode() : undefined;
  if (mode === GameMode.Adventure || mode === GameMode.Spectator) return immune;
  if (mode === GameMode.Creative) { killEntity(stand); return succeed; }
  const last = standHits.get(stand.id);
  if (type.armorStand === "hit" && (last === undefined || system.currentTick - last > 5)) {
    standHits.set(stand.id, system.currentTick);
    return succeed;
  }
  standHits.delete(stand.id);
  const item = new ItemStack("minecraft:armor_stand");
  if (stand.nameTag) item.nameTag = stand.nameTag;
  stand.dimension.spawnItem(item, stand.location);
  stand.runCommand("kill @s");
  return succeed;
}

const objectDamage = "je2be:object_damage";
/** Items and experience orbs have 5 health, which Java keeps as a whole number. */
function hurtObject(entity: Entity, amount: number): ExecutionResult {
  const held = entity.getDynamicProperty(objectDamage), health = Math.trunc(5 - (typeof held === "number" ? held : 0) - amount);
  if (health <= 0) entity.remove();
  else if (amount) entity.setDynamicProperty(objectDamage, 5 - health);
  return succeed;
}

export function damageEntity(id: string, request: DamageRequest): ExecutionResult {
  commandHit = undefined;
  const find = (entityId: string | undefined) => {
    const entity = entityId === undefined ? undefined : world.getEntity(entityId);
    if (entityId !== undefined && !entity?.isValid) throw Error(`entity ${entityId} is unavailable`);
    return entity;
  };
  const entity = find(id)!, type = request.definition ?? damageType(request.type)!;
  const source = {direct: find(request.direct), causing: find(request.causing), from: request.from && {x: request.from[0], y: request.from[1], z: request.from[2]}};
  switch (entity.typeId) {
    case "minecraft:armor_stand": return hurtArmorStand(entity, type, source.causing);
    case "minecraft:item": case "minecraft:xp_orb": return hurtObject(entity, request.amount);
    case "minecraft:ender_crystal": if (fire.has(type.cause)) return immune;
  }
  if (living(entity)) return hurtLiving(entity, type, request, source);
  if (entity.typeId.startsWith("je2be:")) return immune;
  // Boats, minecarts and end crystals take any hit in Java, even one of 0. BDS refuses projectiles and the like.
  return entity.applyDamage(Math.max(request.amount, 1), {cause: type.cause as EntityDamageCause}) ? succeed : immune;
}
