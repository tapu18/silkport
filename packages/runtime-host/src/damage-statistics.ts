import { EntityDamageCause, EquipmentSlot, system, world, type Entity, type EntityDamageSource, type Player } from "@minecraft/server";
import { damageCounts, ignoresResistance, isDamageCriterion, protectionFactor, resistedPart, type DamageCriterion, type RuntimeState } from "@je2be/core/host";
import { attackerOf } from "./advancement-events.ts";

// The criteria that count damage (#2182). For every hit Bedrock reports the damage before and after it, and then one
// change of health, also of nothing. All hits of a tick come before their changes of health, both in the order of the hits.

type Hit = {
  tick: number; id: string; damage: number; cause: string; resisted: number; absorbs: boolean;
  /** A command has counted it. */
  counted?: boolean;
  victim?: string | undefined; attacker?: string | undefined; melee?: boolean;
};
/** Hits that the after event has not reported yet, and those whose change of health is still to come. */
let struck: Hit[] = [], reported: Hit[] = [];

const isPlayer = (entity: Entity | undefined): entity is Player => entity?.typeId === "minecraft:player";
function protection(entity: Entity, cause: string): number {
  const worn = entity.getComponent("minecraft:equippable");
  return protectionFactor(cause, [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet].flatMap(slot => worn?.getEquipment(slot)?.getComponent("minecraft:enchantable")?.getEnchantments() ?? []).map(({type, level}) => [type.id, level] as const));
}
/** What resistance took from a hit, as far as the rest tells: full resistance leaves nothing. */
function resistedOf(entity: Entity, cause: string, damage: number): number {
  const effect = damage > 0 && !ignoresResistance(cause) ? entity.getEffect("resistance") : undefined, part = effect ? resistedPart(effect.amplifier) : 0;
  return part > 0 && part < 1 ? damage / protection(entity, cause) * part / (1 - part) : 0;
}

export const countsDamage = (state: RuntimeState): boolean => [...state.scores.eventCriteria.values()].some(isDamageCriterion);
type Score = (holder: string, criteria: readonly DamageCriterion[], amount: number) => void;
function count(hit: Hit, lost: number, before: number, score: Score): void {
  const {victim, attacker, damage, resisted, melee} = hit;
  for (const [holder, criterion, amount] of damageCounts({victim, attacker, damage, lost, resisted, ...(melee && {meleeFrom: before})})) score(holder, [criterion], amount);
}

function lastHit(id: string): Hit | undefined {
  for (let at = struck.length - 1; at >= 0; at--) if (struck[at]!.id === id) return struck[at]!.tick === system.currentTick ? struck[at] : undefined;
  return undefined;
}
/** The runtime's own damage knows what resistance took even if nothing is left. */
export function resistedByCommand(victim: Entity, resisted: number): void {
  const hit = lastHit(victim.id);
  if (hit) hit.resisted = resisted;
}
/** Count the hit of a command at once: Java's next line reads it. */
export function countCommandHit(victim: Entity, source: EntityDamageSource, {lost, fatal, unseen}: {lost: number; fatal: boolean; unseen?: true}, score: Score): void {
  const hit = unseen ? {tick: system.currentTick, id: victim.id, damage: lost, cause: source.cause, resisted: 0, absorbs: false} : lastHit(victim.id);
  // How much absorption a fatal hit met shows only in the change of health that Bedrock reports later.
  if (!hit || hit.counted || fatal && hit.absorbs) return;
  hit.counted = true;
  const attacker = attackerOf(source);
  count({...hit, victim: isPlayer(victim) ? victim.name : undefined, attacker: isPlayer(attacker) ? attacker.name : undefined}, fatal ? hit.damage : lost, 0, score);
}

/** Counts the hits of the game. `listens` is asked for every hit. */
export function trackDamageStatistics(listens: () => boolean, score: Score): void {
  world.beforeEvents.entityHurt.subscribe(event => {
    const tick = system.currentTick;
    if (struck.length && struck[0]!.tick < tick - 1) struck = struck.filter(hit => hit.tick >= tick - 1);
    if (reported.length && reported[0]!.tick < tick - 1) reported = reported.filter(hit => hit.tick >= tick - 1);
    if (event.cancel || !listens()) return;
    const {hurtEntity: victim, damage, damageSource: {cause}} = event;
    struck.push({tick, id: victim.id, damage, cause, resisted: resistedOf(victim, cause, damage), absorbs: victim.getEffect("absorption") !== undefined});
  });
  const attacks = new Map<string, {tick: number; victim: string}>();
  world.afterEvents.entityHitEntity.subscribe(({damagingEntity, hitEntity}) => {
    if (struck.length && isPlayer(damagingEntity)) attacks.set(damagingEntity.id, {tick: system.currentTick, victim: hitEntity.id});
  });
  world.afterEvents.entityHurt.subscribe(({hurtEntity: victim, damage, damageSource}) => {
    if (!struck.length) return;
    const {cause} = damageSource, at = struck.findIndex(hit => hit.id === victim.id && hit.damage === damage && hit.cause === cause);
    if (at < 0) return;
    const [hit] = struck.splice(at, 1) as [Hit], attacker = attackerOf(damageSource);
    if (isPlayer(victim)) hit.victim = victim.name;
    if (isPlayer(attacker)) {
      hit.attacker = attacker.name;
      const attack = attacks.get(attacker.id);
      hit.melee = (cause === EntityDamageCause.entityAttack || cause === EntityDamageCause.maceSmash) && !hit.counted && attack?.tick === system.currentTick && attack.victim === victim.id;
      if (hit.melee) attacks.delete(attacker.id);
    }
    reported.push(hit);
  });
  world.afterEvents.entityHealthChanged.subscribe(({entity, oldValue, newValue}) => {
    if (!reported.length) return;
    const at = reported.findIndex(hit => hit.id === entity.id), hit = reported[at], lost = oldValue - newValue;
    if (!hit) return;
    // Health that a command or a script sets is reported in the same way.
    const near = 1e-5 * Math.max(20, hit.damage);
    if (lost < -near || lost > hit.damage + near || !hit.absorbs && lost < hit.damage - near) return;
    reported.splice(at, 1);
    // Java's `kill` deals endless damage, which it does not count.
    if (!hit.counted && hit.cause !== EntityDamageCause.selfDestruct) count(hit, lost, oldValue, score);
  });
  world.afterEvents.playerLeave.subscribe(({playerId}) => { attacks.delete(playerId); });
}
