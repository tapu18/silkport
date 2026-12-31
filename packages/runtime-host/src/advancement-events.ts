import { EquipmentSlot, system, world, type Entity, type EntityDamageSource, type ItemStack, type Player } from "@minecraft/server";
import { dimensionId, isLivingType, killCounts, naturalDamageType, type AdvancementEvent, type EventCriterion, type RuntimeEntity, type TriggerItem } from "@je2be/core/host";
import { javaTypeOf } from "./boats.ts";
import { tamedBy } from "./tame-owner.ts";
import { predicateComponents } from "./item-nbt.ts";

// What advancement events hold, read from Bedrock for game events (advancement-triggers.ts) and commands (command-events.ts).

export function entity(e: Entity): RuntimeEntity {
  const {x, y, z} = e.location, rotation = e.getRotation();
  return {id: e.id, ...(e.typeId === "minecraft:player" && {name: (e as Player).name}), type: javaTypeOf(e),
    tags: e.getTags(), position: [x, y, z], rotation: [rotation.y, rotation.x], dimension: dimensionId(e.dimension.id), eyeHeight: 1.62};
}
/** Components are read only when a criterion tests them: an inventory change passes every slot. */
export const item = (s?: ItemStack): TriggerItem | undefined => s ? {id: s.typeId, count: s.amount, max: s.maxAmount, get components() { return predicateComponents(s); }} : undefined;

/** A projectile is gone when the after events of its hit arrive, so it is read in the before event (#667). */
export const hits = new Map<string, {projectile: RuntimeEntity; owner: Entity | undefined; tick: number}>();
/** Who caused the damage. BDS names a snowball itself as the attacker; Java names its owner. */
export function attackerOf({damagingEntity, damagingProjectile}: EntityDamageSource): Entity | undefined {
  const attacker = damagingProjectile && damagingEntity?.id === damagingProjectile.id
    ? hits.get(damagingProjectile.id)?.owner : damagingEntity;
  return attacker?.isValid ? attacker : undefined;
}
/** Java credits a kill to who hit the victim last within these ticks, whatever deals the final damage. A player goes before a mob. */
const creditTicks = 100;
type Credit = {tick: number; player?: {player: Player; tick: number}; attacker?: {entity: Entity; type: string; tick: number}};
/** By victim. Only hits by a player, or on one, are kept. Insertion order is hit order. */
const credits = new Map<string, Credit>();

const isPlayer = (e: Entity | undefined): e is Player => e?.typeId === "minecraft:player";
/** Java holds the owner of a tamed wolf, but of no other pet, responsible for its hits. */
const responsible = (attacker: Entity | undefined): Player | undefined => {
  if (isPlayer(attacker)) return attacker;
  return attacker?.typeId === "minecraft:wolf" ? tamedBy(attacker) : undefined;
};
export function creditHit(victim: Entity, source: EntityDamageSource): void {
  // A creeper that explodes is gone when the after events arrive, but its type can still be read.
  const present = attackerOf(source), attacker = present ?? source.damagingEntity, player = responsible(present), tick = system.currentTick;
  const type = attacker && javaTypeOf(attacker), hitBy = isPlayer(victim) && type !== undefined && isLivingType(type);
  if (!player && !hitBy) return;
  const credit = credits.get(victim.id);
  credits.delete(victim.id);
  credits.set(victim.id, {...credit, tick, ...(player && {player: {player, tick}}), ...(hitBy && {attacker: {entity: attacker!, type, tick}})});
  for (const [id, {tick: last}] of credits) {
    if (tick - last <= creditTicks) break;
    credits.delete(id);
  }
}
/** The entities whose death would be credited to someone. */
export const credited = (): string[] => [...credits.keys()];
/** Java counts no kill of an entity whose health a command sets to 0. */
export const forgetCredit = (victim: Entity): void => { credits.delete(victim.id); };

export interface Death {
  /** The player who dealt the final damage. */
  killer?: Player | undefined;
  /** Who gets the credit in Java: its type, and the player. */
  credit?: {type: string; player?: Player | undefined} | undefined;
}
const settled = {tick: -1, deaths: new Map<string, Death>()};
/** Whose kill a death is. Every reader of one tick gets the same answer, and the victim's hits are over with it. */
export function settleDeath(victim: Entity, source?: EntityDamageSource): Death {
  const now = system.currentTick;
  if (settled.tick !== now) {
    settled.tick = now;
    settled.deaths.clear();
  }
  const known = settled.deaths.get(victim.id);
  if (known) return known;
  if (source) creditHit(victim, source);
  const {player: hit, attacker: last} = credits.get(victim.id) ?? {}, recent = (tick: number) => now - tick <= creditTicks;
  credits.delete(victim.id);
  const player = hit && recent(hit.tick) && hit.player.isValid ? hit.player : undefined;
  // Java forgets a dead attacker when the victim ticks.
  const mob = last && recent(last.tick) && (last.tick === now || last.entity.isValid && (last.entity.getComponent("minecraft:health")?.currentValue ?? 0) > 0) ? last.type : undefined;
  const attacker = source && attackerOf(source);
  const death: Death = {...(isPlayer(attacker) && {killer: attacker}), ...(player ? {credit: {type: "minecraft:player", player}} : mob !== undefined && {credit: {type: mob}})};
  settled.deaths.set(victim.id, death);
  return death;
}
/** Bedrock reports the death of a wither 200 ticks after the fatal hit, when it bursts (#2053). Those settled at the hit, and by what. */
const burst = new Map<string, {tick: number; command: boolean}>();
/** A command has settled this death, so no event of it counts. */
export const settledByCommand = ({id, typeId}: Entity): void => { if (typeId === "minecraft:wither") burst.set(id, {tick: system.currentTick, command: true}); };
/** Calls back once for each death that Bedrock reports, at the time when Java counts it. */
export function onDeath(callback: (event: {deadEntity: Entity; damageSource: EntityDamageSource}) => void): void {
  world.afterEvents.entityHurt.subscribe(({hurtEntity, damageSource}) => {
    if (hurtEntity.typeId !== "minecraft:wither" || !hurtEntity.isValid || (hurtEntity.getComponent("minecraft:health")?.currentValue ?? 1) > 0) return;
    const {id} = hurtEntity, tick = system.currentTick, known = burst.get(id);
    // Every caller of this function gets the hit.
    if (known && (known.command || known.tick !== tick)) return;
    burst.set(id, {tick, command: false});
    callback({deadEntity: hurtEntity, damageSource});
  });
  world.afterEvents.entityDie.subscribe(event => { if (!burst.has(event.deadEntity.id)) callback(event); });
}
/** What the death adds to the criteria that count kills (#2053). */
export function killScores(victim: Entity, {killer, credit}: Death): [holder: string, criteria: EventCriterion[]][] {
  return killCounts({victim: javaTypeOf(victim), ...(isPlayer(victim) && {victimPlayer: victim.name}), killer: killer?.name,
    credit: credit && {type: credit.type, player: credit.player?.name}}) as [string, EventCriterion[]][];
}

/** `done` is what a command dealt. Without it the Java type follows from Bedrock's cause, and the amount is unknown: Bedrock reports it after armor. */
export function damage(source: EntityDamageSource, done?: AdvancementEvent["damage"]): Pick<AdvancementEvent, "source" | "direct" | "damage"> {
  const attacker = attackerOf(source), projectile = source.damagingProjectile;
  const direct = !projectile ? attacker && entity(attacker) : hits.get(projectile.id)?.projectile;
  const type = done ? undefined : naturalDamageType(source.cause, attacker && (attacker.typeId === "minecraft:player" ? "player" : "other"), direct?.type);
  return {...(attacker && {source: entity(attacker)}), ...(direct && {direct}), damage: done ?? (type === undefined ? {} : {type})};
}

export const sameStack = (a?: ItemStack, b?: ItemStack) => a?.typeId === b?.typeId && a?.amount === b?.amount
  && a?.getComponent("minecraft:durability")?.damage === b?.getComponent("minecraft:durability")?.damage;

/** What a player carries, as `inventory_changed` counts it: the container slots by index, then armor and offhand. */
export function carried(player: Player): (ItemStack | undefined)[] {
  const container = player.getComponent("minecraft:inventory")!.container, equipment = player.getComponent("minecraft:equippable");
  return [...Array.from({length: container.size}, (_, slot) => container.getItem(slot)),
    ...[EquipmentSlot.Feet, EquipmentSlot.Legs, EquipmentSlot.Chest, EquipmentSlot.Head, EquipmentSlot.Offhand].map(slot => equipment?.getEquipment(slot))];
}
/**
 * The Java 26.3 scenario measures 43 total slots with ordinary equipment empty.
 * The two slots beyond main inventory, armor and offhand have no projection here.
 */
export const inventoryOf = (stacks: readonly (ItemStack | undefined)[]): (TriggerItem | undefined)[] => [...stacks.map(item), undefined, undefined];
