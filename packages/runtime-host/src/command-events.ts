import { system, world, type Entity, type EntityDamageSource, type ItemStack, type Player, type PlayerInventoryItemChangeAfterEvent } from "@minecraft/server";
import { achieveAdvancements, itemComponentsProperty, restartedCriteria, type AdvancementEvent, type EventCriterion, type ExecutionResult, type ItemOperation, type RewardCall, type RuntimeState } from "@je2be/core/host";
import { attackerOf, carried, credited, creditHit, damage, entity, inventoryOf, item, killScores, sameStack, settledByCommand, settleDeath } from "./advancement-events.ts";
import { craftingOpen } from "./crafting.ts";
import { countCommandHit, countsDamage } from "./damage-statistics.ts";
import { takeCommandHit } from "./damage.ts";

// Java grants an advancement inside the command that achieves it and runs the reward before the next line. Bedrock's
// after events arrive when all functions of the tick have run, so the effects of the runtime's own commands are read
// right after each one, and the after events that report them later are skipped here (#1239).

type Change = {player: string; slot: number; before: ItemStack | undefined; after: ItemStack | undefined; started: boolean};
/** What commands of this tick have granted and Bedrock has not reported yet. Its events arrive in the same tick. */
const granted = {tick: -1, hits: [] as string[], deaths: new Set<string>(), counted: new Set<string>(), kills: new Set<string>(), changes: [] as Change[]};
function current(): typeof granted {
  if (granted.tick !== system.currentTick) {
    granted.tick = system.currentTick;
    granted.hits = [];
    granted.deaths.clear();
    granted.counted.clear();
    granted.kills.clear();
    granted.changes = [];
  }
  return granted;
}

const hitKey = (id: string, {cause, damagingEntity, damagingProjectile}: EntityDamageSource) =>
  JSON.stringify([id, cause, damagingEntity?.id, damagingProjectile?.id]);
/** Whether a command has granted this hit. Each granted hit answers once. */
export function achievedHit(id: string, source: EntityDamageSource): boolean {
  const {hits} = current(), at = hits.length ? hits.indexOf(hitKey(id, source)) : -1;
  if (at >= 0) hits.splice(at, 1);
  return at >= 0;
}
export const achievedDeath = (id: string): boolean => current().deaths.delete(id);
export const DEATH_CRITERIA: readonly EventCriterion[] = ["deathCount", "minecraft.custom:minecraft.deaths", ...restartedCriteria];
/** Whether a command has counted this player's death for the score criteria. */
export const countedDeath = (id: string): boolean => current().counted.delete(id);
const isKillCriterion = (criterion: EventCriterion): boolean => /kill/i.test(criterion);
/** Whether a command has counted the kill of this entity for the score criteria (#2053). */
export const countedKill = (id: string): boolean => current().kills.delete(id);
/** One command can write a slot more than once, so its events run from the stack before it to the stack after it. */
export function achievedChange({player, slot, beforeItemStack, itemStack}: PlayerInventoryItemChangeAfterEvent): boolean {
  const {changes} = current(), at = changes.findIndex(change => change.player === player.id && change.slot === slot);
  const change = changes[at];
  if (!change || !change.started && !sameStack(change.before, beforeItemStack)) return false;
  change.started = true;
  if (sameStack(change.after, itemStack)) changes.splice(at, 1);
  return true;
}

/** Two stacks that differ only in their components count as the same when neither side can tell them apart. */
function unchanged(a: ItemStack | undefined, b: ItemStack | undefined): boolean {
  if (!sameStack(a, b)) return false;
  if (!a || !b) return true;
  return a.isStackable ? a.isStackableWith(b)
    : a.nameTag === b.nameTag && a.getDynamicProperty(itemComponentsProperty) === b.getDynamicProperty(itemComponentsProperty);
}
const alive = (e: Entity) => e.isValid && (e.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
const dead = (e: Entity) => e.isValid && (e.getComponent("minecraft:health")?.currentValue ?? 1) <= 0;
const isPlayer = (e: Entity | undefined): e is Player => e?.typeId === "minecraft:player";

/** Native commands whose effect on the inventory or whose kills Java grants at once. `enchant` is not measured. */
const nativeItems = /(?:^|\srun )(?:give|clear|replaceitem)\s/m, nativeKill = /(?:^|\srun )kill(?:\s|$)/m;

/** Watches the commands of one session. Nothing is read without an advancement or a score criterion that listens. */
export class CommandEvents {
  private readonly state: RuntimeState;
  private readonly score: (holder: string, criteria: readonly EventCriterion[], amount?: number) => void;
  private rewards: RewardCall[] = [];
  constructor(state: RuntimeState, score: (holder: string, criteria: readonly EventCriterion[], amount?: number) => void) {
    this.state = state;
    this.score = score;
  }

  /** The rewards of what the commands did since the last call. */
  take(): readonly RewardCall[] {
    const {rewards} = this;
    if (rewards.length) this.rewards = [];
    return rewards;
  }
  private achieve(event: AdvancementEvent): void { this.rewards.push(...achieveAdvancements(this.state, event)); }

  native<T>(command: string, run: () => T): T {
    if (nativeItems.test(command)) return this.inventories(() => world.getAllPlayers(), run);
    return nativeKill.test(command) ? this.kills(() => world.getAllPlayers(), run) : run();
  }
  /** Java notices what `loot give` adds only when the player ticks, as the after events do. */
  items(operation: ItemOperation, run: () => ExecutionResult): ExecutionResult {
    const ids = operation.kind === "give" || operation.kind === "clear" ? operation.players
      : (operation.kind === "replace" || operation.kind === "lootReplace") && "entities" in operation.to ? operation.to.entities : [];
    return ids.length ? this.inventories(() => ids.map(id => world.getEntity(id)).filter(isPlayer), run) : run();
  }

  private inventories<T>(players: () => Player[], run: () => T): T {
    // What a command gives is no crafting result.
    if (!this.state.advancements.triggers.has("inventory_changed") && !craftingOpen()) return run();
    const before = players().map(player => ({player, stacks: carried(player)}));
    const result = run();
    for (const {player, stacks} of before) {
      if (!player.isValid) continue;
      const after = carried(player), changed = after.flatMap((stack, slot) => unchanged(stacks[slot], stack) ? [] : [slot]);
      if (!changed.length) continue;
      const holder = entity(player), inventory = inventoryOf(after), {size} = player.getComponent("minecraft:inventory")!.container;
      for (const slot of changed) {
        // Bedrock reports no change of armor and the offhand.
        if (slot < size) current().changes.push({player: player.id, slot, before: stacks[slot], after: after[slot], started: false});
        this.achieve({trigger: "inventory_changed", player: holder, inventory, ...(after[slot] && {item: item(after[slot])!})});
      }
    }
    return result;
  }

  /** Java counts a player's death inside the command that kills, so the next line reads it (#1485). */
  private counting<T>(targets: () => (Entity | undefined)[], run: () => T): T {
    if (![...this.state.scores.eventCriteria.values()].some(criterion => DEATH_CRITERIA.includes(criterion))) return run();
    const players = targets().filter(isPlayer).filter(alive);
    const result = run();
    for (const player of players) if (dead(player)) {
      current().counted.add(player.id);
      this.score(player.name, DEATH_CRITERIA);
    }
    return result;
  }

  private countsKills(): boolean { return [...this.state.scores.eventCriteria.values()].some(isKillCriterion); }

  damage(id: string, run: () => ExecutionResult): ExecutionResult {
    return this.counting(() => [world.getEntity(id)], () => this.hits(run));
  }
  private hits(run: () => ExecutionResult): ExecutionResult {
    const {triggers} = this.state.advancements, damaged = countsDamage(this.state);
    if (!damaged && !triggers.has("player_hurt_entity") && !triggers.has("player_killed_entity") && !triggers.has("entity_hurt_player") && !this.countsKills()) return run();
    const result = run(), hit = takeCommandHit();
    if (!result.success || !hit?.victim.isValid) return result;
    if (damaged) countCommandHit(hit.victim, hit.source, hit, this.score);
    const {victim, source, type, dealt, unseen} = hit, attacker = attackerOf(source), done = damage(source, {type, dealt});
    if (!unseen) current().hits.push(hitKey(victim.id, source));
    creditHit(victim, source);
    // Java grants a fatal hit's kill before the hit itself (#1134).
    if (dead(victim)) this.killed(victim, source, done);
    if (isPlayer(attacker)) this.achieve({trigger: "player_hurt_entity", player: entity(attacker), entity: entity(victim), ...done});
    if (isPlayer(victim)) this.achieve({trigger: "entity_hurt_player", player: entity(victim), ...done});
    return result;
  }

  /** A `kill` names no attacker, so only entities that have been hit recently count. */
  kills<T>(targets: () => (Entity | undefined)[], run: () => T): T { return this.counting(targets, () => this.credits(run)); }
  private credits<T>(run: () => T): T {
    if (!this.state.advancements.triggers.has("player_killed_entity") && !this.countsKills()) return run();
    const victims = credited().map(id => world.getEntity(id)).filter(e => e !== undefined).filter(alive);
    const result = run();
    for (const victim of victims) if (dead(victim)) this.killed(victim);
    return result;
  }
  private killed(victim: Entity, source?: EntityDamageSource, done?: ReturnType<typeof damage>): void {
    current().deaths.add(victim.id);
    current().kills.add(victim.id);
    settledByCommand(victim);
    const death = settleDeath(victim, source), player = death.credit?.player;
    for (const [holder, criteria] of killScores(victim, death)) this.score(holder, criteria);
    if (player && player.id !== victim.id) this.achieve({trigger: "player_killed_entity", player: entity(player), entity: entity(victim), ...done});
  }
}
