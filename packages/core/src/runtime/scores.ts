import { TeamState } from "../features/team/state.ts";
import { craftedLoss, type CraftedCriterion } from "./crafted-items.ts";
import { damageCriteria } from "./damage-criteria.ts";
import { countedKillType, type TypedKillCriterion } from "./kill-criteria.ts";
import { countedWhenMined } from "./mined-blocks.ts";
import { usedLoss, type UsedCriterion, type UsedLoss } from "./used-items.ts";

export const eventCriteria = {
  "deathCount": "deathCount",
  "playerKillCount": "playerKillCount",
  "totalKillCount": "totalKillCount",
  ...damageCriteria,
  "custom:deaths": "minecraft.custom:minecraft.deaths",
  "custom:jump": "minecraft.custom:minecraft.jump",
  "custom:leave_game": "minecraft.custom:minecraft.leave_game",
  "custom:mob_kills": "minecraft.custom:minecraft.mob_kills",
  "custom:play_time": "minecraft.custom:minecraft.play_time",
  "custom:player_kills": "minecraft.custom:minecraft.player_kills",
  "custom:sleep_in_bed": "minecraft.custom:minecraft.sleep_in_bed",
  "custom:sleep_in_straw_bed": "minecraft.custom:minecraft.sleep_in_straw_bed",
  "custom:sneak_time": "minecraft.custom:minecraft.sneak_time",
  "custom:time_since_death": "minecraft.custom:minecraft.time_since_death",
  "custom:time_since_rest": "minecraft.custom:minecraft.time_since_rest",
  "custom:total_world_time": "minecraft.custom:minecraft.total_world_time",
} as const;

/** The criteria that a host counts from what it reads of each player in every tick (#2183). */
export const tickCriteria = [
  "minecraft.custom:minecraft.jump", "minecraft.custom:minecraft.play_time", "minecraft.custom:minecraft.sleep_in_bed",
  "minecraft.custom:minecraft.sleep_in_straw_bed", "minecraft.custom:minecraft.sneak_time", "minecraft.custom:minecraft.time_since_death",
  "minecraft.custom:minecraft.time_since_rest", "minecraft.custom:minecraft.total_world_time",
] as const;
export type TickCriterion = typeof tickCriteria[number];
const tickCriterionSet: ReadonlySet<string> = new Set(tickCriteria);
export const isTickCriterion = (criterion: string): criterion is TickCriterion => tickCriterionSet.has(criterion);

/** The criteria that an event, a death, sets back to 0. They count up with the ticks. */
export const restartedCriteria: ReadonlySet<EventCriterion> = new Set<EventCriterion>(["minecraft.custom:minecraft.time_since_death", "minecraft.custom:minecraft.time_since_rest"]);

/**
 * The criteria that show a player's own state, which a host can read (#2052). Commands cannot write their scores.
 * Java's `air` and `xp` belong here too, but Bedrock shows neither the air left nor the total Java counts.
 */
export const stateCriteria = ["health", "food", "level", "armor"] as const;
export type StateCriterion = typeof stateCriteria[number];
const isStateCriterion = (criterion: string | undefined): criterion is StateCriterion => (stateCriteria as readonly (string | undefined)[]).includes(criterion);

export type MinedCriterion = `minecraft.mined:minecraft.${string}`;
export type EventCriterion = typeof eventCriteria[keyof typeof eventCriteria] | MinedCriterion | UsedCriterion | CraftedCriterion | TypedKillCriterion | StateCriterion;

export function eventCriterion(criterion: string | undefined): EventCriterion | undefined {
  if (criterion === undefined || isStateCriterion(criterion)) return criterion;
  const key = criterion.replace(/^minecraft\./, "").replace(":minecraft.", ":");
  if (key.startsWith("mined:")) {
    const block = key.slice("mined:".length);
    return countedWhenMined(block) ? `minecraft.mined:minecraft.${block}` : undefined;
  }
  if (key.startsWith("used:")) {
    const item = key.slice("used:".length);
    return usedLoss(item) ? undefined : `minecraft.used:minecraft.${item}`;
  }
  if (key.startsWith("crafted:")) {
    const item = key.slice("crafted:".length);
    return craftedLoss(item) ? undefined : `minecraft.crafted:minecraft.${item}`;
  }
  const kill = /^(killed|killed_by):(.+)$/.exec(key);
  if (kill) return countedKillType(kill[2]!) ? `minecraft.${kill[1] as "killed" | "killed_by"}:minecraft.${kill[2]!}` : undefined;
  return Object.hasOwn(eventCriteria, key) ? eventCriteria[key as keyof typeof eventCriteria] : undefined;
}

/** Why a criterion that counts uses or crafts of an item is unsupported. Other unsupported criteria have no particular reason. */
export function criterionLoss(criterion: string): UsedLoss | undefined {
  const [, statistic, item] = /^(?:minecraft\.)?(used|crafted):(?:minecraft\.)?(.+)$/.exec(criterion) ?? [];
  return item === undefined ? undefined : statistic === "used" ? usedLoss(item) : craftedLoss(item);
}

/** Whether the runtime keeps this objective criterion working as Java does. Commands and saved objectives share this check (#855). */
export function isSupportedCriterion(criterion: string | undefined): boolean {
  return criterion === "dummy" || criterion === "trigger" || eventCriterion(criterion) !== undefined;
}

/**
 * What changed since a `ScoreWatch` was last read: each changed key with its value at that time (#1365). A key may have
 * returned to that value.
 */
export class ScoreChanges {
  /** The labels of the objectives added, removed or relabelled; undefined for one that did not exist. */
  readonly labels = new Map<string, string | undefined>();
  readonly scores = new Map<string, Map<string, number | undefined>>();
  readonly slots = new Map<string, string | undefined>();
}

/** Collects the changes of a scoreboard until `stop`. Watches are independent of each other. */
export interface ScoreWatch {
  /** The changes since the previous call, or undefined without any. */
  take(): ScoreChanges | undefined;
  stop(): void;
}

/** Runtime-owned Java scoreboard state. Values are signed 32-bit integers. */
export class Scoreboard {
  // Writes go through the methods below so that the watches and the per-objective change marks stay complete (#573).
  readonly #objectives = new Map<string, Map<string, number>>();
  readonly #triggers = new Map<string, Set<string>>();
  readonly #eventCriteria = new Map<string, EventCriterion>();
  readonly #readOnly = new Set<string>();
  readonly #displayNames = new Map<string, string>();
  readonly #displaySlots = new Map<string, string>();
  readonly #playerNames = new Map<string, Map<string, string>>();
  /** Java keeps the teams with the scores. `reset` leaves them as they are. */
  readonly teams = new TeamState();
  get objectives(): ReadonlyMap<string, ReadonlyMap<string, number>> { return this.#objectives; }
  /** Trigger objectives and the holders currently enabled for each. */
  get triggers(): ReadonlyMap<string, ReadonlySet<string>> { return this.#triggers; }
  get eventCriteria(): ReadonlyMap<string, EventCriterion> { return this.#eventCriteria; }
  /** The objectives whose criterion shows a player's state. Only `set` and `reset` change their scores. */
  get readOnly(): ReadonlySet<string> { return this.#readOnly; }
  /** Called before the first of these objectives exists: Java notices only what changes from then on. */
  watchPlayers?: () => void;
  get displayNames(): ReadonlyMap<string, string> { return this.#displayNames; }
  get displaySlots(): ReadonlyMap<string, string> { return this.#displaySlots; }
  get playerNames(): ReadonlyMap<string, ReadonlyMap<string, string>> { return this.#playerNames; }
  /** The changes each watch has not taken yet. Not part of the state's value. */
  readonly #watches = new Set<{changes: ScoreChanges | undefined}>();
  /** Collect what changes from now on, so a host can project only that (#1365). */
  watch(): ScoreWatch {
    const entry: {changes: ScoreChanges | undefined} = {changes: undefined};
    this.#watches.add(entry);
    return {
      take: () => { const {changes} = entry; entry.changes = undefined; return changes; },
      stop: () => { this.#watches.delete(entry); },
    };
  }
  // Call these before the change. Only the first value since the last `take` counts.
  #recordScore(holder: string, objective: string): void {
    for (const entry of this.#watches) {
      const {scores} = entry.changes ??= new ScoreChanges();
      let holders = scores.get(objective);
      if (!holders) scores.set(objective, holders = new Map());
      if (!holders.has(holder)) holders.set(holder, this.get(holder, objective));
    }
  }
  #recordLabel(objective: string): void {
    for (const entry of this.#watches) {
      const {labels} = entry.changes ??= new ScoreChanges();
      if (!labels.has(objective)) labels.set(objective, this.#objectives.has(objective) ? this.#displayNames.get(objective) ?? objective : undefined);
    }
  }
  #recordSlot(slot: string): void {
    for (const entry of this.#watches) {
      const {slots} = entry.changes ??= new ScoreChanges();
      if (!slots.has(slot)) slots.set(slot, this.#displaySlots.get(slot));
    }
  }
  /** Objectives changed since the last takeChanged (added, removed, or any of their data). Not part of the state's value. */
  #changed = new Set<string>();
  /** Return the objectives changed since the previous call and start a new set (#573). */
  takeChanged(): ReadonlySet<string> { const changed = this.#changed; this.#changed = new Set(); return changed; }
  #mark(objective: string): void { this.#changed.add(objective); }

  /** The holders Java's `*` names: everyone with a score in any objective (datapack/score-wildcard). Java iterates in another order, which is not reproduced. */
  trackedHolders(): string[] {
    const holders = new Set<string>();
    for (const scores of this.#objectives.values()) for (const holder of scores.keys()) holders.add(holder);
    return [...holders];
  }

  /** Whether `reset` of the holder would remove anything: a score, an enabled trigger or a display name. */
  tracks(holder: string): boolean {
    for (const scores of this.#objectives.values()) if (scores.has(holder)) return true;
    for (const enabled of this.#triggers.values()) if (enabled.has(holder)) return true;
    for (const names of this.#playerNames.values()) if (names.has(holder)) return true;
    return false;
  }

  addObjective(name: string, criterion?: string, displayName = name): boolean {
    if (this.#objectives.has(name)) return false;
    if (isStateCriterion(criterion)) {
      if (!this.#readOnly.size) this.watchPlayers?.();
      this.#readOnly.add(name);
    }
    this.#mark(name);
    this.#recordLabel(name);
    this.#objectives.set(name, new Map());
    this.#displayNames.set(name, displayName);
    this.#playerNames.set(name, new Map());
    if (criterion === "trigger") this.#triggers.set(name, new Set());
    const event = eventCriterion(criterion);
    if (event) this.#eventCriteria.set(name, event);
    return true;
  }

  removeObjective(name: string): boolean {
    this.#mark(name);
    const scores = this.#objectives.get(name);
    if (scores) {
      this.#recordLabel(name);
      // The objective may come back, with other holders, before the changes are taken.
      if (this.#watches.size) for (const holder of scores.keys()) this.#recordScore(holder, name);
    }
    this.#displayNames.delete(name);
    this.#playerNames.delete(name);
    for (const [slot, id] of this.#displaySlots) if (id === name) { this.#recordSlot(slot); this.#displaySlots.delete(slot); }
    this.#triggers.delete(name);
    this.#eventCriteria.delete(name);
    this.#readOnly.delete(name);
    return this.#objectives.delete(name);
  }
  get(holder: string, objective: string): number | undefined { return this.#objectives.get(objective)?.get(holder); }

  set(holder: string, objective: string, value: number): boolean {
    const scores = this.#objectives.get(objective);
    if (!scores || !Number.isInteger(value) || value < -2147483648 || value > 2147483647) return false;
    if (scores.get(holder) === value) return true;
    this.#recordScore(holder, objective);
    scores.set(holder, value);
    this.#mark(objective);
    return true;
  }

  /** `scoreboard players set`, which Java refuses for a read-only objective. */
  assign(holder: string, objective: string, value: number): boolean {
    return !this.#readOnly.has(objective) && this.set(holder, objective, value);
  }

  /** `execute store … score`. Java cannot write a read-only score either, but creates an unset one as 0. */
  store(holder: string, objective: string, value: number): boolean {
    if (!this.#readOnly.has(objective)) return this.set(holder, objective, value);
    if (this.get(holder, objective) === undefined) this.set(holder, objective, 0);
    return false;
  }

  /** Remove only the holder's value in the objective, keeping its display name and trigger flag. */
  removeScore(holder: string, objective: string): boolean {
    if (!this.#deleteScore(holder, objective)) return false;
    this.#mark(objective);
    return true;
  }

  #deleteScore(holder: string, objective: string): boolean {
    const scores = this.#objectives.get(objective);
    if (!scores?.has(holder)) return false;
    this.#recordScore(holder, objective);
    return scores.delete(holder);
  }

  setDisplaySlot(slot: string, objective: string | undefined): void {
    const previous = this.#displaySlots.get(slot);
    if (previous !== undefined) this.#changed.add(previous);
    if (objective !== undefined) this.#changed.add(objective);
    this.#recordSlot(slot);
    if (objective === undefined) this.#displaySlots.delete(slot); else this.#displaySlots.set(slot, objective);
  }

  setDisplayName(objective: string, label: string): void {
    this.#mark(objective);
    if (this.#objectives.has(objective)) this.#recordLabel(objective);
    this.#displayNames.set(objective, label);
  }

  /** Set or clear (undefined) the holder's display name in an existing objective. */
  setPlayerName(holder: string, objective: string, label: string | undefined): boolean {
    const names = this.#playerNames.get(objective);
    if (!names) return false;
    this.#mark(objective);
    if (label === undefined) names.delete(holder); else names.set(holder, label);
    return true;
  }

  /** Enable or disable `trigger` for the holder. Fails when the objective is not a trigger or nothing changes. */
  setTriggerEnabled(holder: string, objective: string, enabled: boolean): boolean {
    const holders = this.#triggers.get(objective);
    if (!holders || holders.has(holder) === enabled) return false;
    this.#mark(objective);
    if (enabled) holders.add(holder); else holders.delete(holder);
    return true;
  }

  /** Remove the holder's scores and return how many were removed. Java reports success either way. */
  reset(holder: string, objective?: string): number {
    if (objective !== undefined) {
      if (this.#objectives.has(objective)) this.#mark(objective);
      this.#playerNames.get(objective)?.delete(holder); this.#triggers.get(objective)?.delete(holder); return this.#deleteScore(holder, objective) ? 1 : 0;
    }
    for (const [id, names] of this.#playerNames) if (names.delete(holder)) this.#mark(id);
    for (const [id, enabled] of this.#triggers) if (enabled.delete(holder)) this.#mark(id);
    let count = 0;
    for (const id of this.#objectives.keys()) if (this.#deleteScore(holder, id)) { count++; this.#mark(id); }
    return count;
  }

  change(holder: string, objective: string, amount: number, subtract = false): number | undefined {
    if (!Number.isInteger(amount) || amount < 0 || amount > 2147483647 || !this.#objectives.has(objective) || this.#readOnly.has(objective)) return undefined;
    const value = ((this.get(holder, objective) ?? 0) + (subtract ? -amount : amount)) | 0;
    this.set(holder, objective, value);
    return value;
  }

  /**
   * Java treats an unset source as 0 and creates it (datapack/score-selector-holders).
   * Division by zero fails, but still creates an unset target as 0 (datapack/score-zero-divisor).
   * A swap with a read-only source writes the target before it fails (#2052).
   */
  operation(target: string, objective: string, op: ScoreOperation, source: string, sourceObjective: string): number | undefined {
    if (!this.#objectives.has(objective) || !this.#objectives.has(sourceObjective) || this.#readOnly.has(objective)) return undefined;
    const rhs = this.get(source, sourceObjective) ?? 0;
    this.set(source, sourceObjective, rhs);
    const lhs = this.get(target, objective) ?? 0;
    if ((op === '/=' || op === '%=') && rhs === 0) {
      this.set(target, objective, lhs);
      return undefined;
    }
    let result: number;
    switch (op) {
      case '=': result = rhs; break;
      case '+=': result = (lhs + rhs) | 0; break;
      case '-=': result = (lhs - rhs) | 0; break;
      case '*=': result = Math.imul(lhs, rhs); break;
      case '/=': result = Math.floor(lhs / rhs) | 0; break;
      case '%=': result = (lhs - Math.floor(lhs / rhs) * rhs) | 0; break;
      case '<': result = Math.min(lhs, rhs); break;
      case '>': result = Math.max(lhs, rhs); break;
      case '><': result = rhs; if (!this.#readOnly.has(sourceObjective)) this.set(source, sourceObjective, lhs); break;
    }
    this.set(target, objective, result);
    if (op === '><' && this.#readOnly.has(sourceObjective)) return undefined;
    return result;
  }
}

export type ScoreOperation = '=' | '+=' | '-=' | '*=' | '/=' | '%=' | '<' | '>' | '><';
