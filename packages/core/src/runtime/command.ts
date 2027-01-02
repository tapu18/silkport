import { displayRuntime } from "../features/entity/display.ts";
import { interactionRuntime } from "../features/entity/interaction-runtime.ts";
import { itemCommandRejection, itemRuntime } from "../features/item/command.ts";
import { lootCommandRejection, lootRuntime } from "../features/loot/command.ts";
import type { DamageType } from "../features/damage/types.ts";
import type { LootTable } from "../features/loot/table.ts";
import { lecternPlacement, placesLecterns } from "../features/lectern/placement.ts";
import type { CommandIR } from "../command/parser.ts";
import type { CommandResult, ExecutionResult } from "./index.ts";
import { blockNbtRuntime } from "../features/block_nbt/registration.ts";
import { clickRuntime, clickText } from "../features/text/click.ts";
import { nbtTextRuntime, resolveNbtText } from "../features/text/nbt-text.ts";
import type { PackTexts } from "../features/text/pack-text.ts";
import { scoreRuntime } from "../features/score/registration.ts";
import { Scoreboard } from "./scores.ts";
import { StorageState } from "../features/storage/runtime.ts";
import { storageRuntime } from "../features/storage/registration.ts";
import { scheduleRuntime } from "../features/schedule/registration.ts";
import { ScheduleState } from "../features/schedule/runtime.ts";
import { entityNbtRejection, entityNbtRuntime } from "../features/entity_nbt/registration.ts";

import { defaultExecutionContext, dimensionId, type ExecutionContext, type ExecutionHost, type FunctionLine, type RewardCall } from "./context.ts";
import { applyStores, compileModifier, type ExecuteBranch, type Store } from "./execute-steps.ts";
import { staticExecuteRejection } from "./line-capability.ts";
import { runtimeCommandRejection } from "./runtime-command.ts";
import { executeWorldCommand, isRuntimeSetblock } from "./world.ts";
import { forgetLineText, irGrammarVersion, irTextFormat } from "../command/ir-codec.ts";
import type { TextFormat } from "../command/arguments.ts";
import type { VersionRules } from "../command/version.ts";
import { readFunctionArguments } from "./function-arguments.ts";
import type { EntityTypeTags } from "./datapacks.ts";

export type { ExecutionContext, FunctionLine, RewardCall } from "./context.ts";
export { defaultExecutionContext } from "./context.ts";

import { PredicateState } from "./predicates.ts";
import { FunctionTable } from "./function-table.ts";
import { MacroExpansions, type Expansion } from "./macro-expansions.ts";
import { AdvancementState } from "../features/advancement/state.ts";
import { advancementRuntime, readAdvancementCommand } from "../features/advancement/command.ts";

import { summonRuntime } from "../features/entity/summon.ts";
import { markerRuntime } from "../features/entity/marker.ts";
import { killRuntime } from "../features/entity/kill.ts";
import { rotateRuntime } from "../features/entity/rotate.ts";
import { forgetNativeTargets, nativeTargetsRuntime } from "../features/entity/native-targets.ts";
import { spreadPlayersRuntime } from "../features/entity/spread-players.ts";
import { forceloadRuntime } from "../features/forceload/command.ts";
import { timeQueryRuntime } from "../features/time/query.ts";
import { bossbarRuntime } from "../features/bossbar/command.ts";
import { BossbarState } from "../features/bossbar/state.ts";
import { gameRuleRuntime } from "../features/game_rule/command.ts";
import { difficultyRuntime, worldSetting } from "../features/world_setting/command.ts";
import { randomRuntime } from "../features/random/command.ts";
import { glowingRuntime } from "../features/effect/glowing.ts";
import { teamRuntime } from "../features/team/command.ts";
import { spectateRuntime } from "../features/spectate/command.ts";
import { attributeRuntime } from "../features/attribute/command.ts";
import { damageRuntime } from "../features/damage/command.ts";
import { experienceRuntime } from "../features/player/experience.ts";

const synchronousFamilies = [displayRuntime, markerRuntime, interactionRuntime, summonRuntime, scoreRuntime, storageRuntime, blockNbtRuntime, scheduleRuntime, entityNbtRuntime, itemRuntime, lootRuntime, killRuntime, rotateRuntime, timeQueryRuntime, gameRuleRuntime, difficultyRuntime, randomRuntime, bossbarRuntime, teamRuntime, spectateRuntime, attributeRuntime, damageRuntime, experienceRuntime, glowingRuntime] as const;
export const runtimeFamilies = [...synchronousFamilies, nativeTargetsRuntime, spreadPlayersRuntime, forceloadRuntime, advancementRuntime, clickRuntime, nbtTextRuntime] as const;

/**
 * Whether the runtime evaluates this line's terminal itself rather than delegating it to `ExecutionHost.runNative`.
 * Execute modifiers are always runtime-evaluated; this only classifies the command after them.
 */
export function evaluatesInRuntime(ir: CommandIR): boolean {
  const command = ir.command;
  if (!command) return ir.context.length > 0;
  if (command.name === "return") {
    if (command.run) return evaluatesInRuntime(command.run);
    return command.nodes[0]?.value?.kind === "number" || command.nodes[0]?.name === "fail";
  }
  if (command.name === "trigger") return true;
  if (command.name === "function") return command.nodes[0]?.value?.kind === "resource";
  const lectern = lecternPlacement(command, irTextFormat(ir));
  if (lectern && !("reason" in lectern) && placesLecterns(irGrammarVersion(ir))) return true;
  const block = command.nodes[1]?.value;
  if (command.name === "setblock" && block?.kind === "block" && (block.sign || block.container)) return true;
  return runtimeFamilies.some(family => family.assess({status: "parsed", ir}).status === "runtime") || isRuntimeSetblock(command);
}

/** Runtime state shared across commands. */
export class RuntimeState {
  readonly scores = new Scoreboard();
  readonly storage = new StorageState();
  readonly schedule = new ScheduleState();
  readonly advancements = new AdvancementState();
  readonly bossbars = new BossbarState();
  readonly predicates = new PredicateState(this.scores);
  readonly lootTables = new Map<string, LootTable>();
  readonly functions = new FunctionTable();
  /** Functions with their macro arguments filled in (#1856). Not saved. */
  readonly macros = new MacroExpansions(this.functions);
  readonly functionTags = new Map<string, string[]>();
  /** Functions the host runs with a Bedrock implementation (#1152). `functions` also has them, without lines. */
  readonly bedrockFunctions = new Set<string>();
  entityTypeTags: EntityTypeTags | undefined;
  /** How the Java version of the world differs from the newest (#2004). Not saved: the converted pack brings it. */
  versionRules: VersionRules = {};
  /** Fonts and translations of the world's resource pack (#2069). Not saved: the converted pack brings them. */
  packTexts: PackTexts | undefined;
  /** The Java blocks of each block tag that a condition names (#1275). */
  readonly blockTags = new Map<string, readonly string[]>();
  /** The damage types that data packs define or change (#1207). */
  readonly damageTypes = new Map<string, DamageType>();
  /** The damage types of each tag that an advancement names (#1207). */
  readonly damageTags = new Map<string, ReadonlySet<string>>();
  /** Compiled execute modifiers of executed lines (#648). Not saved. */
  readonly preparedLines: PreparedLines = new WeakMap();
  host: ExecutionHost | undefined;
  /** The function line whose frame is running, so a host report without an origin can name it (#905). Not saved. */
  executing: FunctionLine | undefined;

  /** Sees the borders of every function line, and may answer for one (#1593, `line-skips.ts` of the host). Absent when every line runs. */
  lines: LineObserver | undefined;

  /** Runs functions as closures instead of interpreting them (#1627, `closures.ts`). Absent when they are interpreted. */
  closures: FunctionClosures | undefined;

  constructor(host?: ExecutionHost) {
    this.host = host;
  }
}

/** For each function line, `enter` and, unless it gave an outcome, `leave` after the line and everything it called. */
export interface LineObserver {
  /**
   * An outcome replaces running the line: it would have the same one and change nothing. `kept` tells that later calls of
   * the function use the same `ir` object, which lines expanded from a macro do not.
   */
  enter(ir: CommandIR, context: ExecutionContext, kept: boolean, name: string, number: number, execution: Execution): Outcome | undefined;
  leave(outcome: Outcome, execution: Execution): void;
  /** Where the observer is now. `unwind` goes back there when an execution stopped inside lines that never `leave`. */
  mark?(): unknown;
  unwind?(mark: unknown): void;
}

/** Runs a function whose lines were assembled into closures (#1627). */
export interface FunctionClosures {
  /**
   * Run the function, or this expansion of it, with its lines at `depth`. Gives undefined when the interpreter has to.
   * Throws `ExecutionStop`.
   */
  run(id: string, execution: Execution, context: ExecutionContext, depth: number, expansion?: Expansion): Outcome | undefined;
  /** Let go of what was made of the lines of a function, which are made again when it is called (#1987). */
  drop(id: string): void;
}

/** Advance one tick and yield its callbacks in registration order. */
export function* scheduledFunctionCalls(state: RuntimeState): IterableIterator<{id: string; ir: CommandIR}> {
  for (const target of state.schedule.advanceTick()) {
    const names = target.tag ? state.functionTags.get(target.id) ?? [] : [target.id];
    for (const id of names) {
      if (!state.functions.has(id)) continue;
      yield {id, ir: functionCall(id)};
    }
  }
}

export function functionCall(id: string, tag = false): CommandIR {
  const source = `function ${tag ? "#" : ""}${id}`;
  return {source, context: [], command: {name: "function", nodes: [
    {kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id, tag}},
  ]}};
}

/** Run one tick's callbacks using the game loop's execution source. */
export function advanceScheduledTick(state: RuntimeState, budget: ExecutionBudget = defaultExecutionBudget, context: ExecutionContext = defaultExecutionContext(state.host)): {id: string; result: CommandResult}[] {
  const outcomes: {id: string; result: CommandResult}[] = [];
  for (const {id, ir} of scheduledFunctionCalls(state)) outcomes.push({id, result: executeCommand(state, ir, budget, context)});
  return outcomes;
}

/** Per-invocation limits. `instructions`, `depth` and `branches` are for safety and have no counterpart in Java.
 * A branch is charged once for each context a fan-out creates: each entity an `as`/`at`/`on` step selects (except `@s`,
 * which keeps its branch) and each function a tag runs. Conditions and plain function calls continue their branch (#681).
 */
export interface ExecutionBudget {
  instructions: number; depth: number; branches: number;
  /**
   * Java's `max_command_sequence_length` (#2238): at least 1, unlimited when absent. The execution ends when it has counted
   * this many, and what follows goes on. A command counts once in each branch and once more for each step of its `execute`,
   * a function once for each call, and `return` and `if function` not at all (docs/findings/05-コマンドの意味の違い/2238-command-limits.md).
   */
  commands?: number;
  /** Java's `max_command_forks` (#2238): a line fails when one of its `execute` steps gives this many branches. Unlimited when absent. */
  forks?: number;
}
type BudgetLimit = "instructions" | "depth" | "branches" | "time";
/** Where and how far execution got when a budget stopped it (#681). */
export interface BudgetDiagnostic {
  limit: BudgetLimit;
  /** The innermost function line running at that point; absent for a line run outside a function. */
  origin?: FunctionLine;
  /** The command being run or, for branches, the line whose step fanned out. */
  source: string;
  instructions: number;
  branches: number;
  depth: number;
}
export type BudgetExceeded = {success: false; error: `${"instruction" | "depth" | "branch" | "time"} budget exceeded`; budget: BudgetDiagnostic};
const budgetErrors = {instructions: "instruction budget exceeded", depth: "depth budget exceeded", branches: "branch budget exceeded", time: "time budget exceeded"} as const;

/** `test:loop line 1 (function test:loop): 12 branches, 130 instructions, depth 129` */
export function describeBudget(budget: BudgetDiagnostic): string {
  const where = budget.origin ? `${budget.origin.function} line ${budget.origin.line} (${budget.source})` : budget.source;
  return `${where}: ${budget.branches} branches, ${budget.instructions} instructions, depth ${budget.depth}`;
}
// Slow work is the host deadline's to stop: no branch count matches a time (docs/findings/08-性能/1242-branch-budget.md, #1364).
export const defaultExecutionBudget: ExecutionBudget = {instructions: 100000, depth: 128, branches: 10000};
export type Outcome = ExecutionResult & {
  returned?: boolean; explicitReturn?: boolean; rewards?: RewardCall[];
  /** `return run` of a missing function or an empty tag: the function ends, but nothing that waits for its result hears of it (#1379). */
  abandoned?: boolean;
  /** What the functions a line called count as run commands: one for each call, and each of its lines (#1666). */
  calledCommands?: number;
  /** The stores already have every result of the line: a function called from a function before Java 1.20.3 (#1666). */
  stored?: boolean;
  /** No command of the line reported a result, though its function fails with this one: the stores before it keep their values (#1651). */
  unreported?: boolean;
};
type NativeRequest = {kind: "native"; command: NonNullable<CommandIR["command"]>; context: ExecutionContext; source: string};
type Request = {kind: "command"; ir: CommandIR; depth: number; context: ExecutionContext; origin?: FunctionLine; /** Stores of the caller that also take this line's results (#1666). */ stores?: readonly Store[] | undefined; /** What `return run` runs: the first function with a result ends it (#1653). */ returning?: boolean} | {kind: "branch"} | {kind: "checkTime"} | NativeRequest | {kind: "click"; ir: CommandIR; context: ExecutionContext}
  | {kind: "closures"; id: string; depth: number; context: ExecutionContext; expansion?: Expansion | undefined};
export type Frame<T = Outcome> = Generator<Request, T, Outcome>;
/** Called before each delegated command or click display, with the request, so a host can project state the command may read. */
type BeforeNative = (request: NativeRequest | {kind: "click"; ir: CommandIR; context: ExecutionContext}) => Extract<ExecutionResult, {success: false}> | undefined;

const blockWrites: ReadonlySet<string> = new Set(["setblock", "fill", "clone"]);
/** A line that only writes blocks: it tests, stores and calls nothing (#1692). */
export const writesBlocksOnly = ({macro, context, command}: CommandIR): boolean => !!command && blockWrites.has(command.name) && !context.length && !macro;

/** One `executeCommand` and what it has used so far. The interpreter and the closures count on the same one (#1627). */
export interface Execution {
  readonly budget: ExecutionBudget;
  readonly beforeNative: BeforeNative | undefined;
  readonly continueAfterUnknownNative: boolean;
  readonly timeExpired: (() => boolean) | undefined;
  instructions: number;
  branches: number;
  /** What Java counts against `ExecutionBudget.commands`. */
  commands: number;
  readonly commandLimit: number;
  readonly forkLimit: number;
  /** Inside a run of lines that only write blocks (#1692). */
  writing: boolean;
}
type Stopped = BudgetExceeded | Extract<ExecutionResult, {success: false}> | {status: "unknown"; success?: never; error?: never};
/** Unwinds closures, which have no frames, to the command that called them. */
export class ExecutionStop extends Error {
  readonly result: Stopped;
  /** Whether what the execution used is reported, as at a budget. */
  readonly charged: boolean;
  constructor(result: Stopped, charged: boolean) { super("execution stopped"); this.result = result; this.charged = charged; }
}
/** Where a budget stopped the execution. It reports the failure of the line. */
export function budgetStop(state: RuntimeState, {instructions, branches}: Execution, limit: BudgetLimit, origin: FunctionLine | undefined, source: string, depth: number): ExecutionStop {
  if (origin) state.host?.functionFailure?.(origin.function, origin.line, budgetErrors[limit], source);
  return new ExecutionStop({success: false, error: budgetErrors[limit], budget: {limit, ...origin && {origin: {...origin}}, source, instructions, branches, depth}}, true);
}
/** The result of an execution that reached `ExecutionBudget.commands`. As in Java, it is no failure of the line, and nothing that waited for a result hears of it. */
export const COMMAND_LIMIT = "stopped at the command limit";
export const FORK_LIMIT = "too many execute branches";
/** Before everything that Java takes from its queue: the execution ends there when it has used up its commands. */
export function checkCommands({commands, commandLimit}: Execution): void {
  if (commands >= commandLimit) throw new ExecutionStop({success: false, error: COMMAND_LIMIT}, true);
}
/** Java counts every step of an `execute`, also after one that left no branch, except `if function`. */
const countsStep = ({kind, nodes}: CommandIR["context"][number]): boolean => !((kind === "if" || kind === "unless") && nodes[0]?.name === "function");
/** Whether what `return run` ran gave no result: a function without one, or an `execute` without a branch left. */
export const fallsThrough = ({context, command}: CommandIR, error: string): boolean =>
  error === NO_RESULT || !!command && context.length > 0 && (error === "condition failed" || error === "no execution targets");
/** The answer to a `closures` request for a function that the interpreter has to run. */
const INTERPRET: Outcome = {success: false, error: "interpret"};

/** Execute supported commands using an explicit stack of suspended frames. The host may supply a shared tick deadline. */
export function executeCommand(state: RuntimeState, ir: CommandIR, budget: ExecutionBudget = defaultExecutionBudget, context: ExecutionContext = defaultExecutionContext(state.host), beforeNative?: BeforeNative, continueAfterUnknownNative = false, timeExpired?: () => boolean): CommandResult {
  if (Object.values(budget).some(limit => !Number.isSafeInteger(limit) || limit < 0)) return {success: false, error: "invalid execution budget"};
  const execution: Execution = {budget, beforeNative, continueAfterUnknownNative, timeExpired, instructions: 0, branches: 0, commands: 0, commandLimit: budget.commands ?? Infinity, forkLimit: budget.forks ?? Infinity, writing: false};
  const mark = state.lines?.mark?.();
  try {
    const outcome = runCommand(state, ir, execution, {...context, dimension: dimensionId(context.dimension)});
    state.host?.executionCharged?.(execution.instructions, execution.branches, execution.commands);
    return "status" in outcome ? outcome : outcome.success ? {success: true, result: outcome.result} : {success: false, error: outcome.error};
  } catch (error) {
    if (!(error instanceof ExecutionStop)) throw error;
    state.lines?.unwind?.(mark);
    if (error.charged) state.host?.executionCharged?.(execution.instructions, execution.branches, execution.commands);
    return error.result;
  } finally { if (execution.writing) state.host?.blockWriteRun?.(false); }
}

/**
 * Interpret one command within an execution. Closures call it for what they do not run themselves, with the `depth` and
 * `origin` of their line; `counted` when they have already charged the command, `returning` for what `return run` runs.
 * Throws `ExecutionStop`.
 */
export function runCommand(state: RuntimeState, ir: CommandIR, execution: Execution, context: ExecutionContext, depth = 0, initial?: FunctionLine, counted = false, returning = false): Outcome | {status: "unknown"} {
  const {budget, beforeNative, continueAfterUnknownNative, timeExpired} = execution;
  const frames: Frame[] = [];
  // The function line each frame belongs to, so delegated commands can name where they came from.
  const origins: (FunctionLine | undefined)[] = [];
  // The source and depth of each frame, for budget diagnostics.
  const lines: {source: string; depth: number}[] = [];
  let request: Request = {kind: "command", ir, depth, context, returning, ...(initial && {origin: initial})};
  let value: Outcome = {success: true, result: 0};
  let unknown = false;
  const exceeded = (limit: BudgetLimit, origin: FunctionLine | undefined, line: {source: string; depth: number}): ExecutionStop =>
    budgetStop(state, execution, limit, origin, line.source, line.depth);
  while (true) {
    // The first line of a closure checks the time itself.
    if (!counted && request.kind !== "closures" && timeExpired?.()) {
      const origin = origins[origins.length - 1];
      throw request.kind === "command"
        ? exceeded("time", request.origin ?? origin, {source: request.ir.source, depth: request.depth})
        : exceeded("time", origin, lines[lines.length - 1]!);
    }
    if (request.kind === "command") {
      const origin = request.origin ?? origins[origins.length - 1];
      const line = {source: request.ir.source, depth: request.depth};
      if (counted) counted = false;
      else {
        if (++execution.instructions > budget.instructions) throw exceeded("instructions", origin, line);
        if (request.depth > budget.depth) throw exceeded("depth", origin, line);
        checkCommands(execution);
        if ((!request.stores && writesBlocksOnly(request.ir)) !== execution.writing) state.host?.blockWriteRun?.(execution.writing = !execution.writing);
      }
      const family = directFamily(state, request.ir);
      // Same outcome as the frame below for a plain line whose terminal a synchronous family evaluates, without a generator.
      if (family) {
        checkCommands(execution);
        execution.commands++;
        value = family.execute(state, request.ir, request.context);
        if (request.stores) applyStores({stores: request.stores}, value);
        const rewards = state.host?.takeRewards?.();
        if (rewards?.length) {
          origins.push(origin);
          lines.push(line);
          frames.push(runRewards(rewards, request.depth, value));
        }
      } else {
        origins.push(origin);
        lines.push(line);
        frames.push(execute(state, request.ir, request.depth, request.context, execution, request.stores, request.returning));
      }
    } else if (request.kind === "closures") {
      // A chain whose delegated commands run later evaluates branches that a closure would stop at.
      value = !continueAfterUnknownNative && state.closures!.run(request.id, execution, request.context, request.depth, request.expansion) || INTERPRET;
    } else if (request.kind === "native" || request.kind === "click") {
      const failure = beforeNative?.(request);
      if (failure) throw new ExecutionStop(failure, false);
      const native = request.kind === "click" ? state.host?.showClickText?.(request.ir, request.context)
        : state.host?.runNative?.(request.command, request.context, request.source, origins[origins.length - 1]);
      if (native && "status" in native) {
        if (!continueAfterUnknownNative) throw new ExecutionStop(native, false);
        // The converter has ruled out consumers of this result. Keep evaluating independent branches and lines.
        unknown = true;
        value = fail("native command queued");
      } else value = native ?? fail("unsupported command");
      // A native `tp` runs as the entity it moves. Settling an entity that did not move changes nothing.
      if (request.kind === "native" && value.success && ["tp", "teleport"].includes(request.command.name) && request.context.executor !== undefined) {
        state.host?.settleTeleport?.(request.context.executor, movesExecutor(request.command));
      }
    } else if (request.kind === "branch" && ++execution.branches > budget.branches) throw exceeded("branches", origins[origins.length - 1], lines[lines.length - 1]!);
    while (frames.length) {
      state.executing = origins[origins.length - 1];
      const next = frames[frames.length - 1]!.next(value);
      if (!next.done) { request = next.value; break; }
      value = next.value;
      frames.pop();
      origins.pop();
      lines.pop();
    }
    if (!frames.length) return unknown ? {status: "unknown"} : value;
  }
}

/** Whether a `tp` moves its executor: `tp @s …`, or `tp …` without targets. */
const movesExecutor = ({nodes}: NonNullable<CommandIR["command"]>): boolean => {
  const targets = nodes.find(node => node.kind === "argument" && node.name === "targets")?.value;
  return !targets || targets.kind === "selector" && targets.selector.variable === "s";
};

/** Run reward functions after the command that achieved them. The command's own outcome stays. */
function* runRewards(rewards: readonly RewardCall[], depth: number, outcome: Outcome): Frame {
  for (const reward of rewards) yield {kind: "command", ir: functionCall(reward.id), depth: depth + 1, context: reward.context};
  return outcome;
}

/** The family that `execute` would call for a line without macro, rejection or execute modifiers. */
function directFamily(state: RuntimeState, ir: CommandIR): typeof synchronousFamilies[number] | undefined {
  const name = ir.command?.name;
  if (ir.macro || ir.context.length || !name || name === "return" || name === "function") return;
  if (typeof prepareExecute(state, ir) === "string") return;
  const route = terminalRoute(ir);
  return route.kind === "family" ? route.family : undefined;
}

function* execute(state: RuntimeState, ir: CommandIR, depth: number, context: ExecutionContext, execution: Execution, stores: readonly Store[] = [], returning = false): Frame {
  if (ir.macro) return fail("macro requires function arguments");
  const prepared = prepareExecute(state, ir);
  if (typeof prepared === "string") {
    execution.commands += ir.context.length + (ir.command ? 1 : 0);
    return fail(prepared);
  }
  const modifiers = prepared;
  let branches: ExecuteBranch[] = [{context, stores}];
  let failure: Outcome = fail("no execution targets");
  for (const [index, modifier] of modifiers.entries()) {
    const next: ExecuteBranch[] = [];
    const terminal = !ir.command && index === modifiers.length - 1, step = ir.context[index]!;
    // A condition without `run` is the command itself.
    if (countsStep(step) && !terminal) execution.commands++;
    for (const branch of branches) {
      // Many branches can each run a slow step that yields nothing, so let the deadline stop between them (#1364).
      if (branches.length > 1) yield {kind: "checkTime"};
      const result = yield* modifier!(state, branch, depth, ir.source, terminal);
      if ("success" in result) {
        if (result.error !== "condition failed") {
          // Java drops only the branch, except for a `store`.
          if (step.kind !== "store") execution.commands += ir.context.slice(index + 1, ir.command ? undefined : -1).filter(countsStep).length;
          return result;
        }
        failure = result;
      } else {
        for (const child of result) next.push(child);
      }
    }
    branches = next;
    // Java fails the line as a whole, and nothing that waits for its result hears of it.
    if (branches.length >= execution.forkLimit) return fail(FORK_LIMIT);
  }

  // Without a branch no command runs, so a `return run` in front has nothing to give its stores.
  if (!branches.length) return {...failure, unreported: true};
  if (!ir.command && branches.some(branch => branch.conditionOutcome === undefined)) {
    // A rejected macro has source for diagnostics but no executable IR.
    return fail(ir.context.length === 0 && ir.source.startsWith("$") ? SKIPPED + "unsupported macro template" : "missing command");
  }
  let total = 0;
  let succeeded = false;
  let calledCommands = 0;
  let last: Outcome = failure;
  const first = returning && returnsFirst(ir);
  for (const branch of branches) {
    if (branches.length > 1) yield {kind: "checkTime"};
    let outcome: Outcome = branch.conditionOutcome ?? (yield* executeTerminal(state, ir, depth, branch, execution, returning));
    if (branch.conditionOutcome) { checkCommands(execution); execution.commands++; }
    if (!outcome.success && outcome.error.startsWith("unsupported")) {
      if (!state.host?.unsupportedLine) return outcome;
      // The line fails like a Java command, so its stores see the failure (#679).
      outcome = {...outcome, error: SKIPPED + outcome.error};
    }
    if (!outcome.stored) applyStores(branch, outcome);
    calledCommands += outcome.calledCommands ?? 0;
    const achieved = state.host?.takeRewards?.();
    if (outcome.rewards || achieved?.length) {
      const {rewards = [], ...result} = outcome;
      // Java applies the command's result and all criterion updates before running the reward functions.
      outcome = yield* runRewards([...rewards, ...achieved ?? []], depth, result);
    }
    if (outcome.returned || first) return outcome;
    last = outcome;
    if (outcome.success) { total += outcome.result; succeeded = true; }
  }
  return branches.length <= 1 ? last : {...succeeded ? {success: true, result: total} : last, calledCommands};
}

const fail = (error: string): ExecutionResult => ({success: false, error});
/** Prefix of a line's failure when the host continues after unsupported lines (#679). Does not start with `unsupported`. */
export const SKIPPED = "skipped: ";
export const UNKNOWN_FUNCTION = "unknown function";
export const EMPTY_TAG = "the function tag is empty";
/** Whether `return run` of this line ends with its first branch: Java returns after the function of one, even without a result (#1653). */
export const returnsFirst = ({command}: CommandIR): boolean => command?.name === "function" && !command.legacyResult;
const NO_RESULT = "no result";
/** A command that never reported a result, such as a function that ended without `return`. Stores are not written. */
export const noResult = (): ExecutionResult => fail(NO_RESULT);
export const isNoResult = (outcome: CommandResult): boolean => outcome.success === false && outcome.error === NO_RESULT;

type Modifier = NonNullable<ReturnType<typeof compileModifier>>;
type Prepared = string | readonly Modifier[];

/*
 * Per-line analysis that depends only on the parsed line, the host and the text format is reused across executions
 * (#648). Function lines keep their IR objects from load, and IR is not mutated after it is built. Compiled modifiers
 * hold no per-execution state; a different host, its native block condition mode, or text format recompiles.
 * Modifiers capture the host, which can reach the state and its lines, so their cache belongs to the state rather than
 * to a module-level WeakMap whose values would keep their own keys alive.
 */
export type PreparedLines = WeakMap<CommandIR, {host: ExecutionHost | undefined; nativeBlocks: boolean | undefined; format: TextFormat; prepared: Prepared}>;
const routes = new WeakMap<CommandIR, {format: TextFormat; route: TerminalRoute}>();

/** The line's static rejection, or its compiled execute modifiers. Validates the whole chain before any condition runs. */
export function prepareExecute(state: RuntimeState, ir: CommandIR): Prepared {
  const host = state.host, nativeBlocks = host?.nativeBlockConditions, format = irTextFormat(ir);
  const cached = state.preparedLines.get(ir);
  if (cached && cached.host === host && cached.nativeBlocks === nativeBlocks && cached.format === format) return cached.prepared;
  const prepared = compileExecute(host, ir);
  state.preparedLines.set(ir, {host, nativeBlocks, format, prepared});
  return prepared;
}

/**
 * Forget what was made of lines that no call uses any more (#1987). Bedrock's engine would keep the value of a `WeakMap` whose
 * key is gone until it collects cycles (#1927), and these values hold most of the line.
 */
export function forgetLines(state: RuntimeState, lines: readonly CommandIR[]): void {
  for (const line of lines) for (let ir: CommandIR | undefined = line; ir; ir = ir.command?.run) {
    state.preparedLines.delete(ir);
    routes.delete(ir);
    if (ir.command) forgetNativeTargets(ir.command);
    forgetLineText(ir);
  }
}

export function compileExecute(host: ExecutionHost | undefined, ir: CommandIR): Prepared {
  const rejection = staticExecuteRejection(ir);
  if (rejection) return rejection.error;
  const modifiers = ir.context.map(step => compileModifier(step, host, irTextFormat(ir)));
  // Validate the whole chain before any condition can run a function or write a result.
  if (modifiers.some(modifier => !modifier)) return "unsupported execute step";
  return modifiers as Modifier[];
}

type TerminalRoute = {kind: "click"} | {kind: "nbtText"} | {kind: "targets"} | {kind: "spread"} | {kind: "forceload"} | {kind: "advancement"; command: NonNullable<ReturnType<typeof readAdvancementCommand>>}
  | {kind: "family"; family: typeof synchronousFamilies[number]} | {kind: "rejected"; error: string} | {kind: "world"};

/** How a terminal other than `return` and `function` runs. Depends only on the line and its text format. */
export function terminalRoute(ir: CommandIR): TerminalRoute {
  const format = irTextFormat(ir);
  const cached = routes.get(ir);
  if (cached?.format === format) return cached.route;
  const route = routeTerminal(ir);
  routes.set(ir, {format, route});
  return route;
}

function routeTerminal(ir: CommandIR): TerminalRoute {
  if (clickText(ir)) return {kind: "click"};
  if (nbtTextRuntime.assess({status: "parsed", ir}).status === "runtime") return {kind: "nbtText"};
  const advancement = readAdvancementCommand(ir);
  if (advancement) return {kind: "advancement", command: advancement};
  const family = synchronousFamilies.find(entry => entry.assess({status: "parsed", ir}).status === "runtime");
  if (family) return {kind: "family", family};
  if (nativeTargetsRuntime.assess({status: "parsed", ir}).status === "runtime") return {kind: "targets"};
  if (spreadPlayersRuntime.assess({status: "parsed", ir}).status === "runtime") return {kind: "spread"};
  if (forceloadRuntime.assess({status: "parsed", ir}).status === "runtime") return {kind: "forceload"};
  // Entity NBT and runtime-owned state have no native BE counterpart: report why instead of delegating it (#771).
  const rejection = entityNbtRejection(ir) ?? runtimeCommandRejection(ir) ?? itemCommandRejection(ir) ?? lootCommandRejection(ir);
  return rejection ? {kind: "rejected", error: rejection.startsWith("unsupported") ? rejection : "unsupported: " + rejection} : {kind: "world"};
}

function* executeTerminal(state: RuntimeState, ir: CommandIR, depth: number, {context, stores}: ExecuteBranch, execution: Execution, returning: boolean): Frame {
  let outcome: Outcome;
  const command = ir.command;
  if (command && command.name !== "return" && command.name !== "function") { checkCommands(execution); execution.commands++; }
  if (!command) outcome = fail("missing command");
  else if (command.name === "return") {
    const value = command.nodes[0]?.value;
    if (command.run) {
      const ran = yield {kind: "command", ir: command.run, depth, context, returning: true};
      // Java ends the function in a step of its own when nothing has.
      if (!ran.success && !ran.abandoned && fallsThrough(command.run, ran.error)) checkCommands(execution);
      if (!ran.success && (ran.error === UNKNOWN_FUNCTION || ran.error === EMPTY_TAG)) outcome = {...ran, returned: true, abandoned: true};
      else if (!ran.success && ran.error === FORK_LIMIT) outcome = {...noResult(), returned: true, abandoned: true};
      // Java returns failure when the run command produced no result (#468).
      else outcome = isNoResult(ran) && !ran.abandoned ? {success: false, error: "return fail", returned: true, unreported: true} : {...ran, returned: true};
    }
    else if (value?.kind === "number") outcome = {success: true, result: value.value, returned: true};
    else if (command.nodes[0]?.name === "fail") outcome = {success: false, error: "return fail", returned: true};
    else outcome = fail("unsupported return");
  } else if (command.name === "function") {
    const target = command.nodes[0]?.value;
    if (target?.kind !== "resource") outcome = fail("unsupported function");
    else {
      const names = target.tag ? state.functionTags.get(target.id) : [target.id];
      if (!names || names.some(name => !state.functions.has(name))) outcome = fail(UNKNOWN_FUNCTION);
      else {
        const input = readFunctionArguments(ir, state, context);
        if (!input.ok) return fail(input.reason);
        // Before Java 1.20.3 a function called from a function reports 0 before it runs, and nothing after it. The
        // caller's stores take the result of each line instead, also when the function is called from outside (#1666).
        const legacy = command.legacyResult === true, nested = legacy && depth > 0;
        if (nested) applyStores({stores}, {success: true, result: 0});
        const lineStores = legacy && stores.length ? stores : undefined;
        let commands = 0;
        let total = 0;
        let results = 0;
        let single: Outcome | undefined;
        // `return run` takes the result of the first function that has one, and runs no other (#1653).
        const first = returning && !legacy;
        let ended = false;
        for (const name of names) {
          if (ended) break;
          // A tag fans out to each of its functions; a plain call continues the caller's branch (#681).
          if (target.tag) yield {kind: "branch"};
          state.host?.functionStarted?.(name);
          if (state.bedrockFunctions.has(name)) {
            checkCommands(execution);
            execution.commands++;
            single = state.host?.bedrockFunction?.(name, context, input.value) ?? fail("no Bedrock implementation");
            if (single.success) single = {...single, explicitReturn: true};
            else if (!isNoResult(single)) state.host?.functionFailure?.(name, 0, single.error);
            if (nested) applyStores({stores}, single);
            if (!isNoResult(single)) { results++; if (single.success) total = (total + single.result) | 0; ended = first; }
            continue;
          }
          // Lines are decoded on the first call (#774); a pack the converter did not write could still fail here.
          const stored = state.functions.read(name)!;
          const expansion = stored.ok ? state.macros.expand(name, stored.lines, stored.numbers, input.value) : {error: stored.error};
          if (!stored.ok || expansion && "error" in expansion) {
            const {error} = expansion as {error: string};
            single = fail(error);
            state.host?.functionFailure?.(name, 0, error);
            continue;
          }
          checkCommands(execution);
          execution.commands++;
          // Closures neither count their commands nor give each result to the stores of a caller, as a legacy call needs.
          if (state.closures && !legacy) {
            const ran = yield {kind: "closures", id: name, depth: depth + 1, context, expansion: expansion ?? undefined};
            if (ran !== INTERPRET) {
              single = ran;
              if (!isNoResult(ran)) { results++; if (ran.success) total = (total + ran.result) | 0; }
              ended = first && (ran.abandoned || !isNoResult(ran));
              continue;
            }
          }
          const {numbers} = stored;
          let returned: Outcome | undefined;
          let ran = 0;
          for (const [index, line] of (expansion?.lines ?? stored.lines).entries()) {
            const number = numbers?.[index] ?? index + 1;
            const {lines} = state;
            // A line whose result the caller's stores take writes to them, unlike in a call without stores (#1666).
            const kept = !lineStores && stored.lines[index] === line;
            let result = lines?.enter(line, context, kept, name, number, execution);
            if (!result) {
              const finished = yield {kind: "command", ir: line, depth: depth + 1, context, origin: {function: name, line: number}, stores: lineStores};
              lines?.leave(finished, execution);
              result = finished;
            }
            ran += 1 + (result.calledCommands ?? 0);
            if (!result.success && !result.explicitReturn && !isNoResult(result)
                && result.error !== "condition failed" && result.error !== "no execution targets" && result.error !== "return fail") {
              state.host?.functionFailure?.(name, number, result.error, line.source);
            }
            const unsupported = !result.success && result.error.startsWith("unsupported");
            const unsupportedLine = state.host?.unsupportedLine;
            if (unsupported && !unsupportedLine) { returned = result; break; }
            // A failure returned by a called function was already reported at its own line.
            if (unsupportedLine && !result.success && (unsupported || result.error.startsWith(SKIPPED) && !result.explicitReturn)) {
              const error = result.error.startsWith(SKIPPED) ? result.error.slice(SKIPPED.length) : result.error;
              unsupportedLine(error, line.source, {function: name, line: number});
              if (result.returned) { returned = {...result, error: SKIPPED + error}; break; }
              continue;
            }
            if (result.returned) { returned = result; break; }
          }
          if (returned && !returned.success && returned.error.startsWith("unsupported")) { single = returned; break; }
          // A function that ends without `return` reports no result to its caller (#468).
          const result: Outcome = returned?.abandoned ? {...noResult(), abandoned: true} : returned ? (returned.success ? {success: true, result: returned.result, explicitReturn: true} : {success: false, error: returned.error, explicitReturn: true}) : noResult();
          single = result;
          commands += 1 + ran;
          if (returned && !returned.abandoned) { results++; if (result.success) total = (total + result.result) | 0; }
          else if (legacy) total += ran;
          ended = first && !!returned;
        }
        // A tag of several functions succeeds with the sum when any returned, even by `return fail`; one function reports its own result.
        if (legacy && !(single && !single.success && single.error.startsWith("unsupported"))) {
          return nested ? {success: true, result: 0, stored: true, calledCommands: commands} : {success: true, result: total};
        }
        // Java 1.20.3 and later fail the call of a tag without functions, so the stores take 0 (#1666).
        outcome = !names.length ? fail(EMPTY_TAG) : ended || !target.tag || names.length === 1 || (single && !single.success && single.error.startsWith("unsupported")) ? single ?? noResult()
          : results ? {success: true, result: total} : noResult();
      }
    }
  } else {
    const route = terminalRoute(ir);
    if (route.kind === "click" || route.kind === "nbtText") {
      const shown = resolveNbtText(state, ir, context);
      if ("error" in shown) return fail(`unsupported nbt text component: ${shown.error}`);
      return yield clickText(shown) ? {kind: "click", ir: shown, context} : {kind: "native", command: shown.command!, context, source: ir.source};
    }
    if (route.kind === "targets") return yield* nativeTargetsRuntime.execute(state, ir, context);
    if (route.kind === "spread") return yield* spreadPlayersRuntime.execute(state, ir, context);
    if (route.kind === "forceload") return yield* forceloadRuntime.execute(state, ir, context);
    if (route.kind === "advancement") return yield* advancementRuntime.execute(state, route.command, context);
    const setting = route.kind === "world" ? worldSetting(state, ir, context) : undefined;
    if (setting && "failure" in setting) return setting.failure;
    outcome = route.kind === "family" ? route.family.execute(state, ir, context)
      : route.kind === "rejected" ? fail(route.error)
      : (yield* executeWorldCommand(state, command, context, ir.source, irGrammarVersion(ir), irTextFormat(ir))) ?? fail("unsupported command");
    if (setting && outcome.success) outcome = setting.after();
  }
  return outcome;
}
