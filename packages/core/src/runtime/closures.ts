import type { EntitySelector, NbtPathNode, Range, TextFormat } from "../command/arguments.ts";
import { irTextFormat, terminalIR } from "../command/ir-codec.ts";
import type { CommandIR, ExecuteStep, ParsedNode } from "../command/parser.ts";
import { matchVirtualEntityPath } from "../features/entity_nbt/virtual.ts";
import { lecternPlacement } from "../features/lectern/placement.ts";
import { dataGetResult, storageLists } from "../features/storage/runtime.ts";
import type { NbtTag } from "../nbt/nbt.ts";
import {
  budgetStop, checkCommands, compileExecute, ExecutionStop, fallsThrough, FORK_LIMIT, functionCall, isNoResult, noResult, returnsFirst, runCommand, SKIPPED, terminalRoute, writesBlocksOnly,
  type Execution, type FunctionClosures, type Outcome, type RuntimeState,
} from "./command.ts";
import { dimensionId, entityTarget, findEntity, hasTag, scoreHolder, selectRuntimeEntities, type EntityHint, type ExecutionContext, type ExecutionHost, type FunctionLine, type Position, type Rotation, type RuntimeEntity } from "./context.ts";
import { nativeBlockConditionSource, numericStore, storeInEntity } from "./execute-steps.ts";
import type { FunctionUse } from "./function-table.ts";
import type { ExecutionResult } from "./index.ts";
import type { Expansion } from "./macro-expansions.ts";
import { copyPlainNbt, setNbtPath, type ListOptions } from "./nbt-mutation.ts";
import { getNbtPath } from "./nbt-path.ts";
import { ambiguousBlock, blockCandidates, isRuntimeSetblock, namesBlock } from "./world.ts";

// Functions as closures (#1627), used when `RuntimeState.closures` is set, as every `RuntimeSession` does (#1718). When a function is first called, each of its
// lines becomes one JS function made of nested ones for its `execute` steps and its command, so that running it reads no IR.
// What has no closure goes back to the interpreter: a whole line, only its command, or the whole function. State, host
// operations, selections and delegated commands are the interpreter's own, and both count on the same `Execution`.
//
// The branches of a line are followed one by one through all its steps, where the interpreter takes all of them through one
// step after the other. Steps with a closure change nothing, so only the order of the reads differs. When a step fails the
// whole line, or the branches are too many, the interpreter runs the line again, for the same counts and place to stop.

/** A result, the reason of a failure, undefined without a result, or null when nothing may wait for one (`Outcome.abandoned`). */
type R = number | string | undefined | null;
type C = ExecutionContext;
type FunctionBody = (context: C, depth: number) => R;
/** What the stores of a line chose, in the order of the steps: the holders of a selector, or the ID of an entity. */
type Held = readonly (readonly string[])[] | undefined;
/** The rest of the steps and the command. The steps of a line with branches give a reason only when one failed the whole line. */
type Next = (c: C, d: number, h: Held) => R;
type Value = (c: C, d: number) => R;
type Test = (entity: RuntimeEntity, c: C) => boolean;
type Pick = (c: C) => readonly RuntimeEntity[] | string;
type Abort = (error: string) => R;
interface Store {
  success: boolean;
  write: (chosen: readonly string[], stored: number) => void;
  /** Known in advance unless a step chooses them: then `index` tells which. */
  names?: readonly string[]; index: number;
}
/** One command that counts as an instruction: a line, or what its `return run` runs. */
interface Site { origin: FunctionLine; ir: CommandIR; source: string; writes: boolean }
interface Terminal { kind: LineKind; run: Value; /** Its command may have earned rewards that nothing has run yet. */ rewards?: true }
interface Line { kind: LineKind; run: Value }

/**
 * How much of a line has a closure: all of it (`full`), all but the delegated command (`native`), its steps, with a command
 * that a family evaluates (`family`) or that is interpreted (`term`), or nothing (`line`).
 */
export type LineKind = "full" | "native" | "family" | "term" | "line";

class Unsupported extends Error {}
const no = (reason: string): never => { throw new Unsupported(reason); };

const NONE = "no execution targets", FALSE = "condition failed";
/** Never reported: the interpreter runs the line again. */
const TOO_MANY = "too many branches";
/** Failures that are part of how a map works. */
const silent: ReadonlySet<string> = new Set([FALSE, NONE, "return fail"]);
const skip = (error: string): string => error.startsWith("unsupported") ? SKIPPED + error : error;

/**
 * The deepest function that runs as closures. Each step is one more JS call, and Bedrock's stack overflows long before the
 * depth budget (128): at 80 functions with many steps (docs/findings/08-性能/1594-closures.md). The interpreter keeps its own stack.
 */
export const CLOSURE_DEPTH = 32;

/** What running closures share. The flags tell about the last line or selection, and are read before anything else runs. */
class ClosureRuntime {
  readonly state: RuntimeState;
  readonly host: ExecutionHost;
  /** Set while a closure runs. */
  execution!: Execution;
  /** Called from a command-block chain, which can run a block condition as a command. */
  chain = false;
  /** The line ended its function. */
  returned = false;
  /** The interpreted command ended its function. */
  private ended = false;
  /** The result came from a called function, whose own line has reported a failure. */
  passed = false;
  /** The failure that the line reported, as it was. */
  failure: string | undefined;
  /** `Outcome.calledCommands` of the interpreted line, for the observer. */
  private called: number | undefined;
  /** A step failed the whole line and not only its branch. */
  aborted = false;
  /** The last step of a selecting line that left out a branch, and why. The line fails with it when no branch is left. */
  last = -1;
  why = NONE;
  /** How many branches the execution may have while the line selects. */
  private most = Infinity;
  picked: C[] = [];
  held: Held[] = [];
  constructor(state: RuntimeState) { this.state = state; this.host = state.host!; }

  // Budgets, with the same checks as the loop of `runCommand`

  time(site: Site, depth: number): void {
    if (this.execution.timeExpired?.()) throw budgetStop(this.state, this.execution, "time", site.origin, site.source, depth);
  }
  charge(site: Site, depth: number): void {
    const {execution} = this, {budget} = execution;
    this.time(site, depth);
    if (++execution.instructions > budget.instructions) throw budgetStop(this.state, execution, "instructions", site.origin, site.source, depth);
    if (depth > budget.depth) throw budgetStop(this.state, execution, "depth", site.origin, site.source, depth);
    checkCommands(execution);
    if (site.writes !== execution.writing) this.host.blockWriteRun?.(execution.writing = !execution.writing);
  }
  /** Count a command, or the call of a function, as Java does (#2238). */
  spend(): void { checkCommands(this.execution); this.execution.commands++; }
  /**
   * A line starts to select. When it makes fewer branches than `max_command_forks` in all, none of its steps reached it;
   * otherwise the interpreter runs the line again and counts them by step.
   */
  selecting(): void { const {budget, branches, forkLimit} = this.execution; this.most = Math.min(budget.branches, branches + forkLimit - 1); }
  /** A selection made `count` branches. False when they are too many. */
  fan(count: number, site: Site, depth: number): boolean {
    if (!count) return true;
    this.time(site, depth);
    const {execution} = this;
    return (execution.branches += count) <= this.most;
  }

  // Failures

  /** Report the failure of a line, as the interpreter does after it. Gives the failure for a function that ends with it. */
  fail({origin, source}: Site, error: string): string {
    this.failure = error;
    if (silent.has(error)) return error;
    this.host.functionFailure?.(origin.function, origin.line, error, source);
    const reason = error.startsWith(SKIPPED) ? error.slice(SKIPPED.length) : error;
    if (reason === error && !error.startsWith("unsupported")) return error;
    this.host.unsupportedLine!(reason, source, origin);
    return SKIPPED + reason;
  }
  settle(line: Site, result: R): R { return typeof result === "string" && !this.passed ? this.fail(line, result) : result; }

  // Entities

  entity(id: string | undefined): RuntimeEntity | undefined { return id === undefined ? undefined : findEntity(this.host, id); }
  self(id: string | undefined): string | undefined { const entity = this.entity(id); return entity && scoreHolder(entity); }
  select(context: C, target: Parameters<typeof selectRuntimeEntities>[2]): readonly RuntimeEntity[] | string {
    const found = selectRuntimeEntities(this.state, context, target);
    return Array.isArray(found) ? found : found.error;
  }

  // Blocks

  /** A block condition as a command of its own. The source holds `if` or `unless`, so success means that the line goes on. */
  nativeBlock(query: string, context: C, site: Site, depth: number): boolean {
    return typeof this.delegate({name: "gamerule", nodes: []}, query, context, site, depth) === "number";
  }
  /** The block condition of execute-steps.ts, without NBT. */
  block(dimension: string, at: Position, block: {id: string; tag: boolean; states: Record<string, string>}): boolean | string {
    const ids = block.tag ? this.state.blockTags.get(block.id) : [block.id];
    if (!ids) return `unsupported block tag: #${block.id}`;
    const candidates = blockCandidates(this.host, dimension, at);
    if ("error" in candidates) return candidates.error;
    let matches = 0;
    for (const actual of candidates) {
      if (!ids.some(id => namesBlock(id, actual))) continue;
      let same = true;
      for (const key in block.states) if (actual.states[key] !== block.states[key]) { same = false; break; }
      if (same) matches++;
    }
    return matches === 0 ? false : matches === candidates.length ? true : ambiguousBlock.error;
  }

  // NBT

  entityPath(entity: RuntimeEntity, path: readonly NbtPathNode[], format: TextFormat): NbtTag[] | string {
    const found = matchVirtualEntityPath(this.host, entity, path, format);
    return found.ok ? found.values : found.error;
  }
  dataGet(values: readonly NbtTag[], scale: number | undefined, none: string): R {
    return values.length === 1 ? toR(dataGetResult(values[0]!, scale)) : values.length ? "expected one value" : none;
  }
  setStorage(id: string, path: NbtPathNode[], value: NbtTag, lists: ListOptions): R {
    return setNbtPath(this.state.storage.writable(id), path, copyPlainNbt(value), lists) || "nothing changed";
  }
  /** The same for one top-level key and a value without parts. */
  setKey(id: string, key: string, type: "byte" | "int" | "string", value: number | string): R {
    const root = this.state.storage.writable(id).value, before = root.get(key);
    if (before !== undefined && before.type === type && before.value === value) return "nothing changed";
    root.set(key, {type, value} as NbtTag);
    return 1;
  }

  // Commands

  /** Interpret a line that has no closure, which counts itself, or the command of one that is already counted. */
  interpret(ir: CommandIR, context: C, depth: number, origin: FunctionLine, counted: boolean, returning = false): R {
    const outcome = runCommand(this.state, ir, this.execution, context, depth, origin, counted, returning);
    // Without `continueAfterUnknownNative` an unknown result stops the execution.
    if ("status" in outcome) throw Error("unknown native result");
    this.failure = undefined;
    this.passed = !!outcome.explicitReturn;
    this.ended = !!outcome.returned;
    this.called = outcome.calledCommands;
    return outcome.abandoned ? null : toR(outcome);
  }
  /** Interpret a line that is already counted, with its steps. */
  whole(ir: CommandIR, context: C, depth: number, origin: FunctionLine, returning: boolean): R {
    const result = this.interpret(ir, context, depth, origin, true, returning);
    this.returned = this.ended;
    return result;
  }
  family(ir: CommandIR, context: C, {origin}: Site): R {
    const route = terminalRoute(ir);
    if (route.kind !== "family") throw Error(`not evaluated by a family: ${ir.source}`);
    this.state.executing = origin;
    return toR(route.family.execute(this.state, ir, context));
  }
  /** Delegate a command to Bedrock. */
  delegate(command: NonNullable<CommandIR["command"]>, source: string, context: C, site: Site, depth: number): R {
    this.time(site, depth);
    this.state.executing = site.origin;
    const failure = this.execution.beforeNative?.({kind: "native", command, context, source});
    if (failure) throw new ExecutionStop(failure, false);
    const result = this.host.runNative?.(command, context, source, site.origin);
    if (!result) return SKIPPED + "unsupported command";
    if ("status" in result) throw new ExecutionStop(result as {status: "unknown"}, false);
    return toR(result);
  }
  /** Run the functions that the last command earned a player. */
  rewards(depth: number, {origin}: Site): void {
    const rewards = this.host.takeRewards?.(), {passed} = this;
    if (!rewards?.length) return;
    for (const {id, context} of rewards) this.interpret(functionCall(id), context, depth + 1, origin, false);
    this.passed = passed;
  }

  // The observer of lines (#1593)

  outcome(result: R): Outcome {
    const outcome: Outcome = this.failure !== undefined ? {success: false, error: this.failure} : toOutcome(result, this.passed);
    return {...outcome, ...(this.returned && {returned: true}), ...(this.called && {calledCommands: this.called})};
  }
  /** Before a line, or after a function whose lines set these: they tell nothing about the line that called it. */
  forget(): void { this.failure = this.called = undefined; }
  /** Take the outcome that the observer gave instead of running the line. */
  replay(line: Site, outcome: Outcome): R {
    this.returned = !!outcome.returned;
    this.passed = !!outcome.explicitReturn;
    return outcome.abandoned ? null : this.settle(line, toR(outcome));
  }
}

const toR = (result: ExecutionResult): R => result.success ? result.result : isNoResult(result) ? undefined : result.error;
const toOutcome = (result: R, explicitReturn: boolean): Outcome => result === undefined ? noResult() : result === null ? {...noResult(), abandoned: true}
  : {...(typeof result === "number" ? {success: true, result} : {success: false, error: result}), ...(explicitReturn && {explicitReturn})};

const inlineArguments = new Set(["tag", "type", "scores", "distance", "limit", "sort"]);
/** Whether the closures evaluate the selector. The others go through `selectEntities`. */
const inline = (selector: EntitySelector): boolean =>
  selector.arguments.every(({key, value}) => inlineArguments.has(key) && !(value.kind === "resource" && value.tag))
    && (selector.variable !== "s" || !selector.arguments.some(({key}) => key === "sort" || key === "limit"));
const word = (node: ParsedNode | undefined): string => node?.value?.kind === "word" ? node.value.value : no("objective");
const selectorOf = (node: ParsedNode | undefined): EntitySelector | undefined => node?.value?.kind === "selector" ? node.value.selector : undefined;
const bounds = ({min = -Infinity, max = Infinity}: Range): [number, number] => [min, max];
/** `@s`, which keeps its branch. */
const single = (node: ParsedNode | undefined): boolean => { const selector = selectorOf(node); return selector?.variable === "s" && inline(selector); };
/** Whether the step of a store chooses where it writes. */
const choosing = ({kind, nodes}: ExecuteStep): boolean => kind === "store" && (nodes[1]?.name === "entity" || nodes[2]?.value?.kind === "selector");
/** The entities that a step makes branches of. */
const selecting = (step: ExecuteStep): ParsedNode | undefined => step.kind === "as" || step.kind === "at" ? step.nodes[0]
  : (step.kind === "positioned" || step.kind === "rotated") && step.nodes[0]?.name === "as" ? step.nodes[1] : undefined;
const squared = (entity: RuntimeEntity, from: Position): number => {
  const [x, y, z] = entity.position, dx = x - from[0], dy = y - from[1], dz = z - from[2];
  return dx * dx + dy * dy + dz * dz;
};
/** Delegated commands whose host operation needs nothing around it. */
const plainNative: ReadonlySet<string> = new Set(["setblock", "fill", "clone", "tag", "particle", "playsound", "stopsound"]);

/** `resolvePosition` for coordinates without `^`. */
function position(node: ParsedNode | undefined, source: string): (p: Position) => Position {
  const value = node?.value;
  if (value?.kind !== "coordinates" || value.coordinates.length !== 3 || value.coordinates[0]!.kind === "local") return no("local or unknown coordinates");
  const tokens = source.slice(node!.start, node!.end).split(" ");
  const [x, y, z] = value.coordinates.map(({kind, value}, i) => kind === "relative" ? value
    : value + (node!.parser === "minecraft:vec3" && i !== 1 && /^-?\d+$/.test(tokens[i] ?? "") ? 0.5 : 0)) as Position;
  const [rx, ry, rz] = value.coordinates.map(({kind}) => kind === "relative") as [boolean, boolean, boolean];
  if (rx && ry && rz) return p => [p[0] + x, p[1] + y, p[2] + z];
  if (!rx && !ry && !rz) return () => [x, y, z];
  return p => [rx ? p[0] + x : x, ry ? p[1] + y : y, rz ? p[2] + z : z];
}

/** Assembles one function. */
class Assembler {
  private readonly rt: ClosureRuntime;
  private readonly owner: LineClosures;
  private readonly id: string;
  /** The line being assembled, and the command in it whose steps are. */
  private at!: Site;
  private site!: Site;
  /** What the step being assembled does with a branch that does not go on. */
  private drop!: Abort;
  constructor(owner: LineClosures, rt: ClosureRuntime, id: string) { this.owner = owner; this.rt = rt; this.id = id; }

  /** `stored` has the lines before macro arguments were filled in, when they were. */
  function(lines: readonly CommandIR[], numbers: readonly number[] | undefined, stored = lines): FunctionBody {
    const {rt, id} = this, {state} = rt, sites: Site[] = [], body: Value[] = [], interpreted: boolean[] = [], kinds: [LineKind, string?][] = [];
    let returns = false;
    for (const [index, ir] of lines.entries()) {
      const site = this.at = this.site = {origin: {function: id, line: numbers?.[index] ?? index + 1}, ir, source: ir.source, writes: writesBlocksOnly(ir)};
      sites.push(site);
      if (ir.command?.name === "return") returns = true;
      try {
        const {run, kind} = this.line(ir, false);
        body.push(run);
        interpreted.push(false);
        kinds.push([kind]);
      } catch (error) {
        // The interpreter alone knows whether the function ends there.
        if (!(error instanceof Unsupported) || ir.command?.name === "return") throw error;
        kinds.push(["line", error.message]);
        body.push((c, d) => rt.settle(site, rt.interpret(ir, c, d, site.origin, false)));
        interpreted.push(true);
      }
    }
    for (const [kind, reason] of kinds) this.owner.count(kind, reason);
    const count = body.length;
    const observed: FunctionBody = (c, d) => {
      for (let i = 0; i < count; i++) {
        const site = sites[i]!, observer = state.lines!, kept = observer.enter(site.ir, c, stored[i] === site.ir, id, site.origin.line, rt.execution);
        let result: R;
        rt.passed = rt.returned = false;
        rt.forget();
        if (kept) result = rt.replay(site, kept);
        else {
          if (!interpreted[i]) rt.charge(site, d);
          state.executing = site.origin;
          result = body[i]!(c, d);
          observer.leave(rt.outcome(result), rt.execution);
        }
        if (rt.returned) { rt.returned = false; return result; }
      }
      return undefined;
    };
    return (c, d) => {
      if (state.lines) return observed(c, d);
      for (let i = 0; i < count; i++) {
        const site = sites[i]!;
        // An interpreted line counts itself.
        if (!interpreted[i]) rt.charge(site, d);
        state.executing = site.origin;
        rt.passed = false;
        const result = body[i]!(c, d);
        if (returns && rt.returned) { rt.returned = false; return result; }
      }
      return undefined;
    };
  }

  /** `wanted`: what `return run` runs. Its result and failures go to the line. */
  private line(ir: CommandIR, wanted: boolean): Line {
    const {command} = ir, {rt, at, site} = this;
    if (ir.macro) no("macro");
    if (!command) return no("condition without run");
    const rejection = compileExecute(rt.host, ir);
    if (typeof rejection === "string") no(`rejected: ${rejection}`);
    const fan = ir.context.some(step => { const node = selecting(step); return !!node && !single(node); });
    const stores: Store[] = [];
    let dynamic = 0;
    for (const step of ir.context) if (step.kind === "store") {
      const [how, kind, target, objective] = step.nodes, success = how?.name === "success";
      if (kind?.name === "entity") {
        const {path, number} = numericStore(step) ?? no("store entity"), format = irTextFormat(ir), {state} = rt;
        stores.push({success, index: dynamic++, write: ([id], stored) => {
          // A called function has set its own line, and the host names this one when the write fails.
          state.executing = site.origin;
          storeInEntity(rt.host, id!, path, number(stored), format, rt.state.versionRules.oldArrayFractions);
        }});
        continue;
      }
      if (kind?.name !== "score") no(`store ${kind?.name}`);
      const value = target?.value, name = value?.kind === "name" && value.value !== "*" ? value.value : undefined;
      if (name === undefined && value?.kind !== "selector") no("store holder");
      const key = word(objective), {scores} = rt.state;
      stores.push({success, write: (holders, stored) => { for (const holder of holders) scores.store(holder, key, stored); }, ...(name === undefined ? {index: dynamic++} : {index: -1, names: [name]})});
    }

    const returning = command.name === "return";
    if (returning && (stores.length || wanted)) no("return behind store");
    const {kind, run, rewards} = returning ? this.returning(command) : this.command(ir, wanted);
    const terminal = this.finish(run, stores, !!rewards, site);
    const report = (result: R): R => wanted ? result : rt.settle(at, result);
    if (!ir.context.length) return {kind, run: wanted ? terminal as Value : (c, d) => report(terminal(c, d, undefined))};
    // Java counts all of them, also after one that left no branch, but for those behind a `store` that failed.
    const count = ir.context.length;
    const refund = (i: number): void => { if (ir.context[i]!.kind === "store") rt.execution.commands -= count - 1 - i; };
    if (!fan) {
      const steps = this.steps(ir, terminal, i => error => { refund(i); return error; }, () => error => error);
      return {kind, run: (c, d) => { rt.execution.commands += count; const result = steps(c, d, undefined); return wanted ? result : report(result); }};
    }

    const push: Next = dynamic ? (c, _d, h) => { rt.picked.push(c); rt.held.push(h); return undefined; } : c => { rt.picked.push(c); return undefined; };
    const delegates = ir.context.some(({kind, nodes}) => (kind === "if" || kind === "unless") && nodes[0]?.name === "block");
    const select = this.steps(ir, push, i => error => { rt.aborted = true; refund(i); return error; }, i => error => {
      if (i >= rt.last) { rt.last = i; rt.why = error; }
      return undefined;
    });
    const first = wanted && returnsFirst(ir);
    // As in Java, every branch passes the steps before the command runs for the first of them.
    return {kind, run: (c, d) => {
      // A condition that Bedrock tests cannot be tested again.
      if (delegates && rt.chain) return report(rt.whole(ir, c, d, site.origin, wanted));
      const {execution} = rt, {branches, commands} = execution;
      const picked: C[] = rt.picked = [], held: Held[] | undefined = dynamic ? rt.held = [] : undefined;
      rt.last = -1;
      rt.selecting();
      execution.commands += count;
      const stopped = select(c, d, undefined);
      if (rt.aborted) {
        rt.aborted = false;
        if (execution.branches - branches <= 1 && stopped !== TOO_MANY) return report(stopped);
        // The interpreter would have counted the branches of each step before the one that failed, and may have stopped there.
        execution.branches = branches;
        execution.commands = commands;
        return report(rt.whole(ir, c, d, site.origin, wanted));
      }
      let total = 0, succeeded = false, last: R = rt.why;
      const all = picked.length;
      for (let i = 0; i < all; i++) {
        if (all > 1) rt.time(site, d);
        last = terminal(picked[i]!, d, held && held[i]);
        if (rt.returned || first) return report(last);
        if (typeof last === "number") { total += last; succeeded = true; }
      }
      if (all > 1 && succeeded) { rt.passed = false; return total; }
      return report(last);
    }};
  }

  /** The command with what follows it: the stores, from the last one, and then the functions it earned. */
  private finish(run: Value, stores: readonly Store[], rewards: boolean, site: Site): Next {
    const {rt} = this;
    if (!stores.length) return rewards ? (c, d) => { const result = run(c, d); rt.rewards(d, site); return result; } : run;
    const reversed = [...stores].reverse();
    return (c, d, h) => {
      const result = run(c, d);
      // A function without a result stores nothing.
      if (result !== undefined && result !== null) for (const {success, write, names, index} of reversed) {
        write(names ?? h![index]!, typeof result === "number" ? success ? 1 : result : 0);
      }
      if (rewards) rt.rewards(d, site);
      return result;
    };
  }

  private returning({nodes, run}: NonNullable<CommandIR["command"]>): Terminal {
    const {rt, at} = this;
    if (!run) {
      const value = nodes[0]?.value, result = value?.kind === "number" ? value.value : nodes[0]?.name === "fail" ? "return fail" : no("return");
      return {kind: "full", run: () => { rt.returned = true; return result; }};
    }
    if (run.command?.name === "return") no("return run return");
    if (run.command?.name === "function") {
      const target = run.command.nodes[0]?.value;
      const names = target?.kind !== "resource" ? undefined : target.tag ? rt.state.functionTags.get(target.id) : [target.id];
      if (!names?.length || names.some(name => !rt.state.functions.has(name))) no("return run of a missing function");
    }
    const inner = this.site = {origin: at.origin, ir: run, source: run.source, writes: writesBlocksOnly(run)};
    const {kind, run: go} = this.line(run, true);
    return {kind, run: (c, d) => {
      rt.charge(inner, d);
      const result = go(c, d);
      // Java ends the function in a step of its own when nothing has.
      if (result === undefined || typeof result === "string" && !rt.passed && fallsThrough(run, result)) checkCommands(rt.execution);
      rt.returned = true;
      // A line with too many branches ends it without a result.
      if (result === FORK_LIMIT && !rt.passed) return null;
      // Java fails when what ran gave no result.
      return result === undefined ? "return fail" : typeof result === "string" && !rt.passed ? skip(result) : result;
    }};
  }

  // The steps of `execute`

  /** Chain the steps from the last one. */
  private steps(ir: CommandIR, last: Next, abort: (step: number) => Abort, drop: (step: number) => Abort): Next {
    let next = last, held = ir.context.filter(choosing).length;
    for (let i = ir.context.length - 1; i >= 0; i--) {
      this.drop = drop(i);
      next = this.step(ir.context[i]!, ir, next, abort(i), () => --held);
    }
    return next;
  }

  private step(step: ExecuteStep, ir: CommandIR, next: Next, abort: Abort, held: () => number): Next {
    const [first, second] = step.nodes;
    switch (step.kind) {
      case "as": return this.each(first, (c, e) => ({executor: e.id, position: c.position, rotation: c.rotation, anchor: c.anchor, dimension: c.dimension}), next, abort);
      case "at": return this.each(first, (c, e) => ({executor: c.executor!, position: e.position, rotation: e.rotation, anchor: c.anchor, dimension: dimensionId(e.dimension)}), next, abort);
      case "positioned": {
        if (first?.name === "as") return this.each(second, (c, e) => ({executor: c.executor!, position: e.position, rotation: c.rotation, anchor: c.anchor, dimension: c.dimension}), next, abort);
        const at = position(first, ir.source);
        return (c, d, h) => next({executor: c.executor!, position: at(c.position), rotation: c.rotation, anchor: "feet", dimension: c.dimension}, d, h);
      }
      case "rotated": {
        if (first?.name === "as") return this.each(second, (c, e) => ({executor: c.executor!, position: c.position, rotation: e.rotation, anchor: c.anchor, dimension: c.dimension}), next, abort);
        const value = first?.value;
        if (value?.kind !== "coordinates" || value.coordinates.length !== 2) return no("rotated");
        const [{kind: a, value: x}, {kind: b, value: y}] = value.coordinates as [typeof value.coordinates[0] & {}, typeof value.coordinates[0] & {}], ra = a === "relative", rb = b === "relative";
        return (c, d, h) => next({executor: c.executor!, position: c.position, rotation: [ra ? c.rotation[0] + x : x, rb ? c.rotation[1] + y : y] as Rotation, anchor: c.anchor, dimension: c.dimension}, d, h);
      }
      case "align": {
        const axes = word(first), x = axes.includes("x"), y = axes.includes("y"), z = axes.includes("z"), {floor} = Math;
        return (c, d, h) => {
          const p = c.position;
          return next({executor: c.executor!, position: [x ? floor(p[0]) : p[0], y ? floor(p[1]) : p[1], z ? floor(p[2]) : p[2]], rotation: c.rotation, anchor: c.anchor, dimension: c.dimension}, d, h);
        };
      }
      case "anchored": {
        const anchor = word(first) as C["anchor"];
        return (c, d, h) => next({executor: c.executor!, position: c.position, rotation: c.rotation, anchor, dimension: c.dimension}, d, h);
      }
      case "if": case "unless": return this.condition(step, ir, next, abort);
      case "store": {
        if (step.nodes[1]?.name === "entity") {
          const one = this.one(step.nodes[2]), index = held();
          return (c, d, h) => {
            const entity = one(c);
            return typeof entity === "string" ? abort(entity) : next(c, d, index ? [...h!, [entity.id]] : [[entity.id]]);
          };
        }
        const {rt} = this, {scores} = rt.state, key = word(step.nodes[3]);
        if (step.nodes[2]?.value?.kind === "name") return (c, d, h) => scores.objectives.has(key) ? next(c, d, h) : abort("unknown objective");
        const pick = this.select(step.nodes[2]), index = held();
        return (c, d, h) => {
          if (!scores.objectives.has(key)) return abort("unknown objective");
          const list = pick(c);
          if (typeof list === "string") return abort(list);
          if (!list.length) return abort(NONE);
          const names = list.map(scoreHolder);
          return next(c, d, index ? [...h!, names] : [names]);
        };
      }
      default: return no(`execute ${step.kind}`);
    }
  }

  private each(node: ParsedNode | undefined, make: (c: C, entity: RuntimeEntity) => C, next: Next, abort: Abort): Next {
    const {rt, site, drop} = this, selector = selectorOf(node);
    if (selector && single(node)) {
      const test = this.filter(selector);
      return (c, d, h) => {
        const entity = rt.entity(c.executor);
        return !entity || test && !test(entity, c) ? drop(NONE) : next(make(c, entity), d, h);
      };
    }
    const pick = this.select(node), self = selector?.variable === "s";
    return (c, d, h) => {
      const list = pick(c);
      if (typeof list === "string") return abort(list);
      if (!self && !rt.fan(list.length, site, d)) return abort(TOO_MANY);
      for (const entity of list) {
        if (list.length > 1) rt.time(site, d);
        const result = next(make(c, entity), d, h);
        if (rt.aborted) return result;
      }
      return list.length ? undefined : drop(NONE);
    };
  }

  private condition(step: ExecuteStep, ir: CommandIR, next: Next, abort: Abort): Next {
    const {rt, site, drop} = this, S = rt.state.scores, [kind, second, third, fourth, fifth, sixth] = step.nodes, wanted = step.kind === "if";
    switch (kind?.name) {
      case "score": {
        const objective = word(third), left = this.holder(second, abort);
        if (fourth?.name === "matches" && fifth?.value?.kind === "range") {
          const [min, max] = bounds(fifth.value.range);
          const test = (holder: string, c: C, d: number, h: Held): R => {
            const a = S.get(holder, objective);
            if (a === undefined && !S.objectives.has(objective)) return abort("unknown objective");
            return (a !== undefined && a >= min && a <= max) === wanted ? next(c, d, h) : drop(FALSE);
          };
          return typeof left === "string" ? (c, d, h) => test(left, c, d, h) : left(test);
        }
        const operator = fourth?.name ?? "";
        if (!["=", "<", "<=", ">", ">="].includes(operator)) no("score comparison");
        // Which of less, equal and greater passes, so that no operator needs a function of its own.
        const lt = operator[0] === "<", gt = operator[0] === ">", eq = operator.includes("=");
        const other = word(sixth), right = this.holder(fifth, abort);
        const test = (l: string, r: string, c: C, d: number, h: Held): R => {
          const a = S.get(l, objective), b = S.get(r, other);
          if (a === undefined && !S.objectives.has(objective) || b === undefined && !S.objectives.has(other)) return abort("unknown objective");
          return (a !== undefined && b !== undefined && (a < b ? lt : a > b ? gt : eq)) === wanted ? next(c, d, h) : drop(FALSE);
        };
        if (typeof left === "string") return typeof right === "string" ? (c, d, h) => test(left, right, c, d, h) : right((r, c, d, h) => test(left, r, c, d, h));
        if (typeof right === "string") return left((l, c, d, h) => test(l, right, c, d, h));
        return left((l, c, d, h) => right((r, c, d, h) => test(l, r, c, d, h))(c, d, h));
      }
      case "entity": {
        const selector = selectorOf(second);
        if (selector && single(second)) {
          const test = this.filter(selector);
          return (c, d, h) => {
            const entity = rt.entity(c.executor);
            return (!!entity && (!test || test(entity, c))) === wanted ? next(c, d, h) : drop(FALSE);
          };
        }
        const pick = this.select(second);
        return (c, d, h) => {
          const list = pick(c);
          return typeof list === "string" ? abort(list) : list.length > 0 === wanted ? next(c, d, h) : drop(FALSE);
        };
      }
      case "data": {
        if (fourth?.value?.kind !== "nbtPath") return no("if data path");
        const {path} = fourth.value;
        if (second?.name === "storage" && third?.value?.kind === "resource") {
          const test = this.storageTest(third.value.id, path);
          return (c, d, h) => test() === wanted ? next(c, d, h) : drop(FALSE);
        }
        if (second?.name !== "entity") return no(`if data ${second?.name}`);
        const one = this.one(third), format = irTextFormat(ir);
        return (c, d, h) => {
          const entity = one(c);
          if (typeof entity === "string") return abort(entity);
          const values = rt.entityPath(entity, path, format);
          return typeof values === "string" ? abort(values) : values.length > 0 === wanted ? next(c, d, h) : drop(FALSE);
        };
      }
      case "block": {
        const block = third?.value;
        if (block?.kind !== "block" || block.nbt) return no("if block with NBT");
        const at = position(second, ir.source), query = nativeBlockConditionSource(step, ir.source), predicate = block.bedrockPredicate, {host} = rt, {floor} = Math;
        const plain = {id: block.id, tag: block.tag, states: block.states};
        return (c, d, h) => {
          // A chain runs the conditions it has a command for in Bedrock.
          if (rt.chain && host.hasNativeBlockCondition?.(query) !== false) return rt.nativeBlock(query, c, site, d) ? next(c, d, h) : drop(FALSE);
          const p = at(c.position), where: Position = [floor(p[0]), floor(p[1]), floor(p[2])];
          const matched = !predicate || !host.matchBlock || block.tag && !rt.state.blockTags.has(block.id) ? rt.block(c.dimension, where, plain)
            : host.matchBlock(c.dimension, where, predicate) ?? "block position not loaded";
          return typeof matched === "string" ? abort(matched) : matched === wanted ? next(c, d, h) : drop(FALSE);
        };
      }
      case "dimension": {
        const target = dimensionId(second?.value?.kind === "resource" && !second.value.tag ? second.value.id : no("if dimension"));
        return (c, d, h) => (c.dimension === target) === wanted ? next(c, d, h) : drop(FALSE);
      }
      default: return no(`if ${kind?.name}`);
    }
  }

  private storageTest(id: string, path: NbtPathNode[]): () => boolean {
    const {storage} = this.rt.state, [node] = path;
    if (path.length === 1 && node?.kind === "key") { const {key} = node; return () => storage.get(id).value.has(key); }
    if (path.length === 1 && node?.kind === "filter" && node.compound && node.filter.type === "compound" && node.filter.value.size === 1) {
      const [[key, {type, value}]] = node.filter.value as unknown as [[string, NbtTag]];
      if (["byte", "short", "int", "string"].includes(type)) return () => {
        const tag = storage.get(id).value.get(key);
        return tag !== undefined && tag.type === type && tag.value === value;
      };
    }
    return () => getNbtPath(storage.get(id), path).length > 0;
  }

  // The command after the steps

  private command(ir: CommandIR, wanted: boolean): Terminal {
    const command = ir.command!, {nodes} = command, {rt, site} = this, {origin} = site;
    if (command.name === "function") {
      // Its lines write the stores of this one, and their number is its result (#1666).
      if (command.legacyResult) no("function before 1.20.3");
      const target = nodes[0]?.value;
      if (target?.kind === "resource" && !target.tag && nodes.length === 1 && rt.state.functions.has(target.id)) return {kind: "full", run: this.call(target.id, ir)};
      const terminal = terminalIR(ir);
      return {kind: "term", run: (c, d) => rt.interpret(terminal, c, d, origin, true, wanted)};
    }
    const route = terminalRoute(ir);
    if (route.kind === "family") {
      const direct = command.name === "scoreboard" ? this.scoreboard(nodes) : command.name === "data" ? this.data(ir, nodes) : undefined;
      // A plain line gives the reason as it is, and one with steps marks what is unsupported.
      const marked = (run: Value): Value => ir.context.length ? (c, d) => { const result = run(c, d); return typeof result === "string" ? skip(result) : result; } : run;
      return direct ? {kind: "full", run: marked((c, d) => { rt.spend(); return direct(c, d); })} : {kind: "family", run: marked(c => { rt.spend(); return rt.family(ir, c, site); }), rewards: true};
    }
    const block = nodes[1]?.value;
    if (route.kind === "world" && plainNative.has(command.name) && !(block?.kind === "block" && (block.sign || block.container)) && !lecternPlacement(command, irTextFormat(ir))
      && !(rt.host.writeBlock && isRuntimeSetblock(command))) {
      return {kind: "native", run: (c, d) => { rt.spend(); const result = rt.delegate(command, ir.source, c, site, d); return typeof result === "string" ? skip(result) : result; }, rewards: true};
    }
    // The interpreter would run the rewards before the stores of this line.
    if (ir.context.some(step => step.kind === "store")) no(`store of ${command.name}`);
    const terminal = terminalIR(ir);
    return {kind: "term", run: (c, d) => rt.interpret(terminal, c, d, origin, true)};
  }

  private call(id: string, ir: CommandIR): Value {
    const {rt, owner, site} = this, slot = owner.slot(id), {use} = slot, {functions} = rt.state, terminal = terminalIR(ir), {host} = rt;
    return (c, d) => {
      const body = d < owner.depth ? slot.body ??= owner.assemble(id) : undefined;
      if (!body) return rt.interpret(terminal, c, d, site.origin, true);
      use.used = functions.clock;
      host.functionStarted?.(id);
      rt.spend();
      const result = body(c, d + 1);
      rt.forget();
      rt.passed = result !== undefined && result !== null;
      return result;
    };
  }

  private scoreboard(nodes: readonly ParsedNode[]): Value | undefined {
    const {rt} = this, S = rt.state.scores, [group, operation, target, objective, fifth, source, sourceObjective] = nodes;
    if (group?.name !== "players") return;
    // undefined is `@s` without arguments.
    const holder = this.simpleHolder(target);
    if (holder === false || objective?.value?.kind !== "word") return;
    const key = objective.value.value;
    const held = (act: (holder: string) => R): Value => holder !== undefined ? () => act(holder)
      : c => { const self = rt.self(c.executor); return self === undefined ? NONE : act(self); };
    switch (operation?.name) {
      case "set": {
        if (fifth?.value?.kind !== "number") return;
        const amount = fifth.value.value;
        return held(name => S.assign(name, key, amount) ? amount : "score set failed");
      }
      case "add": case "remove": {
        if (fifth?.value?.kind !== "number") return;
        const amount = fifth.value.value, subtract = operation.name === "remove";
        return held(name => S.change(name, key, amount, subtract) ?? "score change failed");
      }
      case "get": return held(name => S.get(name, key) ?? "score missing");
      case "operation": {
        const from = this.simpleHolder(source);
        if (from === false || fifth?.value?.kind !== "word" || sourceObjective?.value?.kind !== "word") return;
        const op = fifth.value.value as Parameters<typeof S.operation>[2], other = sourceObjective.value.value;
        if (holder !== undefined && from !== undefined) return () => S.operation(holder, key, op, from, other) ?? "score operation failed";
        return c => {
          const self = rt.self(c.executor);
          return self === undefined ? NONE : S.operation(holder ?? self, key, op, from ?? self, other) ?? "score operation failed";
        };
      }
    }
    return;
  }

  private data(ir: CommandIR, nodes: readonly ParsedNode[]): Value | undefined {
    const {rt} = this, {storage} = rt.state, [operation, kind, target, path] = nodes;
    const scale = nodes[4]?.value?.kind === "number" ? nodes[4].value.value : undefined;
    if (path?.value?.kind !== "nbtPath") return;
    const steps = path.value.path;
    if (kind?.name === "storage" && target?.value?.kind === "resource") {
      const {id} = target.value, value = nodes[6]?.value;
      if (operation?.name === "get") return () => rt.dataGet(getNbtPath(storage.get(id), steps), scale, "expected one value");
      if (operation?.name === "modify" && nodes[4]?.name === "set" && nodes[5]?.name === "value" && value?.kind === "nbt" && nodes.length === 7) {
        const [step] = steps, tag = value.value, lists = storageLists(irTextFormat(ir), rt.state.versionRules);
        if (steps.length === 1 && step?.kind === "key" && (tag.type === "byte" || tag.type === "int" || tag.type === "string")) {
          const {key} = step, {type, value} = tag;
          return () => rt.setKey(id, key, type, value);
        }
        return () => rt.setStorage(id, steps, tag, lists);
      }
    }
    if (kind?.name === "entity" && operation?.name === "get") {
      const selector = selectorOf(target);
      if (selector?.variable !== "s" || selector.arguments.length) return;
      const format = irTextFormat(ir);
      return c => {
        const entity = rt.entity(c.executor);
        if (!entity) return "no entity was found";
        const values = rt.entityPath(entity, steps, format);
        return typeof values === "string" ? values : rt.dataGet(values, scale, "no elements match the path");
      };
    }
    return;
  }

  // Selections

  /** A name, undefined for `@s` without arguments, false for anything else. */
  private simpleHolder(node: ParsedNode | undefined): string | undefined | false {
    const value = node?.value;
    if (value?.kind === "name") return value.value === "*" ? false : value.value;
    return value?.kind === "selector" && value.selector.variable === "s" && !value.selector.arguments.length ? undefined : false;
  }
  /** The holder of a condition: a name, or a step that goes on with the one it selects. */
  private holder(node: ParsedNode | undefined, abort: Abort): string | ((then: (holder: string, c: C, d: number, h: Held) => R) => Next) {
    const {rt} = this, simple = this.simpleHolder(node);
    if (typeof simple === "string") return simple;
    if (simple === undefined) return then => (c, d, h) => { const name = rt.self(c.executor); return name === undefined ? abort(NONE) : then(name, c, d, h); };
    if (node?.value?.kind !== "selector") return no("score holder");
    const pick = this.select(node);
    return then => (c, d, h) => {
      const list = pick(c);
      if (typeof list === "string") return abort(list);
      return list.length !== 1 ? abort(list.length ? "expected one score holder" : NONE) : then(scoreHolder(list[0]!), c, d, h);
    };
  }
  private one(node: ParsedNode | undefined): (c: C) => RuntimeEntity | string {
    const {rt} = this, selector = selectorOf(node);
    if (selector?.variable === "s" && !selector.arguments.length) return c => rt.entity(c.executor) ?? "no entity was found";
    const pick = this.select(node);
    return c => {
      const list = pick(c);
      return typeof list === "string" ? list : list.length === 1 ? list[0]! : list.length ? "only one entity is allowed" : "no entity was found";
    };
  }

  /** `selectEntities` for the selectors that `inline` accepts. */
  private select(node: ParsedNode | undefined): Pick {
    const {rt} = this, {host} = rt, target = entityTarget(node?.value) ?? no("selector");
    if (target.kind !== "selector" || !inline(target.selector)) return c => rt.select(c, target);
    const {selector} = target, args = selector.arguments, {variable} = selector, test = this.filter(selector);
    if (variable === "s") return c => { const entity = rt.entity(c.executor); return entity && (!test || test(entity, c)) ? [entity] : []; };
    const tags: string[] = [], without: string[] = [];
    let type: string | undefined, limit = ["p", "r", "n"].includes(variable) ? 1 : Infinity;
    let sort = variable === "p" || variable === "n" ? "nearest" : variable === "r" ? "random" : "arbitrary";
    for (const {key, value, negated} of args) {
      if (key === "tag" && value.kind === "string" && value.value) (negated ? without : tags).push(value.value);
      if (key === "type" && value.kind === "resource" && !negated) type ??= value.id;
      if (key === "limit" && value.kind === "number") limit = value.value;
      if (key === "sort" && value.kind === "string") sort = value.value;
    }
    if (sort === "random") return c => rt.select(c, target);
    const onlyPlayers = ["a", "p", "r"].includes(variable), players = onlyPlayers || type === "minecraft:player";
    const hint: EntityHint | undefined = players || tags.length || without.length || type !== undefined
      ? {tags, playersOnly: players, ...(type !== undefined && !players && {type}), ...(without.length && {without})} : undefined;
    const range = args.find(({key}) => key === "distance")?.value, max = range?.kind === "range" ? range.range.max : undefined;
    const wide = hint ?? {tags, playersOnly: false};
    const hinted: (c: C) => EntityHint | undefined = max === undefined ? () => hint : c => ({...wide, near: {position: c.position, dimension: c.dimension, max}});
    const player = (entity: RuntimeEntity) => entity.type === "minecraft:player";
    const keep: Test | undefined = !onlyPlayers ? test : test ? (e, c) => player(e) && test(e, c) : player;
    const list = keep ? (c: C): readonly RuntimeEntity[] => {
      const found: RuntimeEntity[] = [];
      for (const entity of host.entities(hinted(c))) if (keep(entity, c)) found.push(entity);
      return found;
    } : () => host.entities(hint);
    if (sort !== "arbitrary") {
      const sign = sort === "nearest" ? 1 : -1;
      return c => list(c).slice().sort((a, b) => sign * (squared(a, c.position) - squared(b, c.position))).slice(0, limit);
    }
    return limit === Infinity ? list : c => list(c).slice(0, limit);
  }

  /** The arguments that an entity has to pass, or undefined without any. */
  private filter(selector: EntitySelector): Test | undefined {
    const S = this.rt.state.scores, self = selector.variable === "s";
    const tests = selector.arguments.flatMap(({key, value, negated}): Test[] => {
      if (key === "type" && value.kind === "resource") { const {id} = value; return [negated ? e => e.type !== id : e => e.type === id]; }
      if (key === "tag" && value.kind === "string") {
        const tag = value.value;
        return [!tag ? e => !e.tags.length !== !!negated : negated ? e => !hasTag(e, tag) : e => hasTag(e, tag)];
      }
      if (key === "scores" && value.kind === "scores") return Object.entries(value.scores).map(([objective, range]): Test => {
        const [min, max] = bounds(range);
        return e => { const score = S.get(scoreHolder(e), objective); return score !== undefined && score >= min && score <= max; };
      });
      if (key === "distance" && value.kind === "range") {
        const [min, max] = bounds(value.range);
        return [(e, c) => {
          if (!self && dimensionId(e.dimension) !== c.dimension) return false;
          const distance = Math.sqrt(squared(e, c.position));
          return distance >= min && distance <= max;
        }];
      }
      return [];
    });
    const [a, b] = tests;
    if (tests.length < 2) return a;
    if (tests.length === 2) return (e, c) => a!(e, c) && b!(e, c);
    return (e, c) => { for (const test of tests) if (!test(e, c)) return false; return true; };
  }
}

/** Where a call finds the function. Filled by the first call, so that functions can call themselves. */
interface Slot { body?: FunctionBody | undefined; readonly use: FunctionUse }

/** Functions of one state as closures. Setting `RuntimeState.closures` to one switches them on. */
export class LineClosures implements FunctionClosures {
  readonly depth: number;
  /** Assembled lines, and why some went back to the interpreter. */
  readonly kinds: Record<LineKind, number> = {full: 0, native: 0, family: 0, term: 0, line: 0};
  readonly reasons: Record<string, number> = {};
  assembled = 0;
  /** Expansions of macro functions, of which one function can have many. */
  expansions = 0;
  /** Functions that are always interpreted. */
  readonly refused = new Map<string, string>();
  /** Entries from the interpreter. */
  entered = 0;
  private readonly state: RuntimeState;
  private rt: ClosureRuntime | undefined;
  private version = -1;
  private slots = new Map<string, Slot>();
  /** Null for one that the interpreter has to run. */
  private bodies = new WeakMap<Expansion, FunctionBody | null>();

  constructor(state: RuntimeState, depth = CLOSURE_DEPTH) { this.state = state; this.depth = depth; }

  run(id: string, execution: Execution, context: C, depth: number, expansion?: Expansion): Outcome | undefined {
    const {state} = this;
    // Without `unsupportedLine`, an unsupported line stops its callers too.
    // With so few branches allowed, a line can have too many without a selection, which closures do not notice.
    if (depth > this.depth || !state.host?.unsupportedLine || execution.forkLimit <= 1) return;
    if (this.rt?.host !== state.host || this.version !== state.functions.version) this.reset();
    const rt = this.rt!, body = expansion ? this.expanded(expansion) : this.slot(id).body ??= this.assemble(id);
    if (!body) return;
    this.entered++;
    // A Bedrock implementation that a closure called can start another execution.
    const {execution: outer, chain} = rt;
    rt.execution = execution;
    rt.chain = !!state.host.nativeBlockConditions;
    try { return toOutcome(body(context, depth), true); }
    finally { rt.execution = outer; rt.chain = chain; rt.passed = rt.returned = rt.aborted = false; }
  }

  private reset(): void {
    this.rt = new ClosureRuntime(this.state);
    this.version = this.state.functions.version;
    this.slots = new Map();
    this.bodies = new WeakMap();
    this.refused.clear();
  }
  count(kind: LineKind, reason?: string): void { this.kinds[kind]++; if (reason) this.reasons[reason] = (this.reasons[reason] ?? 0) + 1; }
  slot(id: string): Slot {
    let slot = this.slots.get(id);
    if (!slot) this.slots.set(id, slot = {use: this.state.functions.use(id)});
    return slot;
  }
  /** Callers hold the slot, and assemble the function again. */
  drop(id: string): void { const slot = this.slots.get(id); if (slot) slot.body = undefined; }
  /** Undefined for a function that the interpreter has to run. */
  assemble(id: string): FunctionBody | undefined {
    if (this.refused.has(id)) return;
    const {state} = this, refuse = (reason: string) => { this.refused.set(id, reason); return undefined; };
    if (state.bedrockFunctions.has(id)) return refuse("Bedrock implementation");
    const read = state.functions.read(id);
    if (!read?.ok) return refuse("unreadable");
    if (read.lines.some(line => line.macro)) return refuse("macro");
    try {
      const body = new Assembler(this, this.rt!, id).function(read.lines, read.numbers);
      this.assembled++;
      return body;
    }
    catch (error) { if (error instanceof Unsupported) return refuse(error.message); throw error; }
  }
  private expanded(expansion: Expansion): FunctionBody | undefined {
    // Assembling costs about as much as the first interpretation, but leaves more behind (docs/findings/08-性能/1856-macro-expansions.md).
    if (!expansion.kept) return;
    let body = this.bodies.get(expansion);
    if (body === undefined) {
      const {id, lines, numbers, stored} = expansion;
      try {
        body = new Assembler(this, this.rt!, id).function(lines, numbers, stored);
        this.expansions++;
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error;
        body = null;
      }
      this.bodies.set(expansion, body);
    }
    return body ?? undefined;
  }
}
