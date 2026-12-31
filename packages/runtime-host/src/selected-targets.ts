import { entityTarget, hasTag, selectRuntimeEntities, type CommandIR, resolvePosition, type CommandResult, type ExecutionContext, type Position, type RuntimeState } from "@je2be/core/host";
import { settleMoved } from "./above-plates.ts";
import { NATIVE_FAILED } from "./diagnostics.ts";
import type { EntityRoster } from "./entity-roster.ts";
import { isHeldKill } from "./held-kills.ts";
import { attempt } from "./host-result.ts";
import { killEntity } from "./kill.ts";
import { bedrockDimension } from "./native.ts";
import { canMove, pendingMarker } from "./pending-markers.ts";
import { currentEntity, currentId, presentEntity } from "./replaced-entities.ts";
import { moveOnly } from "./stand-pitch.ts";

// 対象をランタイムで選ぶ `tag … add|remove` と、対象が 0 体の `kill`（#1506）、対象がスタンドインだけの `kill` と `tp <対象> <座標>`（#1771）。
// どれも BE のコマンドを呼ばない。

type Command = NonNullable<CommandIR["command"]>;
type Target = NonNullable<ReturnType<typeof entityTarget>>;
type Plan = {target: Target; tag?: {name: string; add: boolean}; to?: Command["nodes"][number]};

const plans = new WeakMap<Command, Plan | null>();
function readPlan(command: Command): Plan | null {
  let plan = plans.get(command);
  if (plan === undefined) plans.set(command, plan = compile(command));
  return plan;
}
function compile({name, nodes}: Command): Plan | null {
  const moves = name === "tp" || name === "teleport";
  if (name !== "tag" && name !== "kill" && !moves) return null;
  const [targets, operation, tag] = nodes;
  // A name can also be a UUID, which only BE's own failure covers.
  const target = targets?.value?.kind === "selector" ? entityTarget(targets.value) : undefined;
  if (!target) return null;
  if (name === "kill") return {target};
  // A place without a rotation or something to face.
  if (moves) return nodes.length === 2 && operation?.name === "location" && operation.value?.kind === "coordinates" ? {target, to: operation} : null;
  if (operation?.name !== "add" && operation?.name !== "remove" || tag?.value?.kind !== "word" && tag?.value?.kind !== "string") return null;
  const changed = tag.value.value, add = operation.name === "add";
  return {target: changedBy(target, changed, add), tag: {name: changed, add}};
}

/** For a command that is not used any more (#1987). */
export function forgetSelectedTargets(command: Command): void {
  plans.delete(command);
  reaches.delete(command);
}

/** Commands that Bedrock runs, for an observer only: every entity that one may change besides the executor. */
const reaches = new WeakMap<Command, Target | null>();
function reachOf(command: Command): Target | null {
  let reach = reaches.get(command);
  if (reach === undefined) reaches.set(command, reach = findReach(command));
  return reach;
}
function findReach({name, nodes}: Command): Target | null {
  if (!/^(?:kill|tp|teleport|effect)$/.test(name)) return null;
  const value = nodes.find(node => node.name === "targets")?.value, target = value?.kind === "selector" ? entityTarget(value) : undefined;
  if (target?.kind !== "selector" || !["a", "e", "s"].includes(target.selector.variable)) return null;
  // Which ones a limit leaves is Bedrock's choice.
  return {...target, selector: {...target.selector, arguments: target.selector.arguments.filter(({key}) => key !== "limit" && key !== "sort")}};
}

/**
 * Leave out the entities that already are as the command makes them, so that the index drops them before any is wrapped.
 * A selector with a limit counts them, and `@s` needs no enumeration.
 */
function changedBy(target: Plan["target"], tag: string, add: boolean): Plan["target"] {
  if (target.kind !== "selector" || !["a", "e"].includes(target.selector.variable)) return target;
  const {selector} = target, {arguments: args} = selector;
  if (args.some(({key, value, negated}) => key === "limit" || key === "tag" && value.kind === "string" && value.value === tag && negated === add)) return target;
  return {...target, selector: {...selector, arguments: [...args, {key: "tag", negated: add, value: {kind: "string", value: tag}}]}};
}

/**
 * Java's `tp` counts a killed entity that the line still runs as, but neither moves nor turns it (#1844). Undefined for a line
 * that names other targets, or an entity that the runtime cannot look for.
 */
function teleportKilled(state: RuntimeState, {nodes}: Command, context: ExecutionContext): CommandResult | undefined {
  for (const {name, value} of nodes) {
    if (name !== "targets" && name !== "destination" && name !== "facingEntity") continue;
    if (name === "targets" && (value?.kind !== "selector" || value.selector.variable !== "s")) return;
    const target = entityTarget(value), found = target && selectRuntimeEntities(state, context, target);
    if (!Array.isArray(found)) return;
    if (found.length !== 1) return {success: false, error: NATIVE_FAILED};
  }
  return {success: true, result: 1};
}

/** Java types whose stand-in in Bedrock has no health, drops nothing and is no player's victim. */
const standIns: ReadonlySet<string> = new Set(["minecraft:marker", "minecraft:interaction", "minecraft:block_display", "minecraft:item_display", "minecraft:text_display"]);
/** Those that carry nobody, so that nothing else moves with them. */
const riderless: ReadonlySet<string> = new Set(["minecraft:marker", "minecraft:interaction"]);
/** Farther places are left to Bedrock's own checks. */
const inWorld = ([x, y, z]: Position): boolean => Math.abs(x) < 29_999_984 && Math.abs(z) < 29_999_984 && y >= -64 && y < 320;

const argumentCount = (target: Target): number => target.kind === "selector" ? target.selector.arguments.length : -1;

/** Hears what `runSelected` did (#1593). */
export interface SelectionObserver {
  /** The command changed nothing, and what it looked at went through the host. */
  unchanged(): void;
  /** Only this tag of these entities changed. */
  retagged(tag: string, add: boolean, ids: readonly string[]): void;
  /** Bedrock is about to run a command that changes no other entities than these, and what rides them. */
  reaches(ids: readonly string[]): void;
}

/**
 * Run a command without Bedrock's own selection, or return undefined for one that Bedrock must run: any other command, a
 * selector that the runtime cannot evaluate, and a `kill` or `tp` with a target that is no stand-in. Only for a phase that
 * can write to the world. `changing` is called before entities are killed or moved.
 */
export function runSelected(state: RuntimeState, roster: EntityRoster, command: Command, context: ExecutionContext, source: string, changing: () => void, observer?: SelectionObserver): CommandResult | undefined {
  const reach = observer && reachOf(command), reached = reach ? selectRuntimeEntities(state, context, reach) : undefined;
  if (observer && Array.isArray(reached)) observer.reaches(reached.map(entity => entity.id));
  if ((command.name === "tp" || command.name === "teleport") && context.executor !== undefined && isHeldKill(currentId(context.executor))) {
    const left = teleportKilled(state, command, context);
    if (left) { changing(); return left; }
  }
  const plan = readPlan(command);
  if (!plan) return;
  // Without a limit, that is what the command selects too.
  const entities = reached && reach && !plan.tag && argumentCount(reach) === argumentCount(plan.target) ? reached : selectRuntimeEntities(state, context, plan.target);
  if (!Array.isArray(entities)) return;
  const none = {success: false, error: NATIVE_FAILED} as const;
  if (plan.to) {
    if (!entities.length) { observer?.unchanged(); return none; }
    const {dimension} = context;
    if (!entities.every(entity => riderless.has(entity.type) && entity.dimension === dimension)) return;
    const position = resolvePosition(plan.to, source, context, state.host);
    if (!inWorld(position)) return;
    const [x, y, z] = position, at = {x, y, z};
    changing();
    const result = attempt(() => roster.moving(() => {
      let moved = 0;
      for (const {id} of entities) {
        const marker = pendingMarker(currentId(id));
        if (marker && canMove(marker, at)) moveOnly(marker, () => marker.teleport(at));
        else { const entity = currentEntity(id); if (entity) moveOnly(entity, () => entity.teleport(at)); moved++; }
      }
      if (moved) settleMoved(bedrockDimension(dimension), at);
    }));
    return result.ok ? {success: true, result: entities.length} : {success: false, error: result.error.message};
  }
  if (!plan.tag) {
    if (!entities.length) { observer?.unchanged(); return none; }
    if (!entities.every(({type}) => standIns.has(type))) return;
    changing();
    let killed = 0;
    const result = attempt(() => roster.removing(new Set(entities.map(({id}) => id)), () => { for (const {id} of entities) { const entity = presentEntity(id); if (entity && killEntity(entity)) killed++; } }));
    if (!result.ok) return {success: false, error: result.error.message};
    return killed ? {success: true, result: killed} : none;
  }
  const {name, add} = plan.tag;
  // Java counts, and Bedrock is told of, only the entities that change.
  const retagged = entities.filter(entity => hasTag(entity, name) !== add);
  if (!retagged.length) { observer?.unchanged(); return none; }
  let changed = 0;
  const result = attempt(() => roster.retag(name, () => {
    for (const {id} of retagged) {
      const entity = presentEntity(id);
      if (entity && (add ? entity.addTag(name) : entity.removeTag(name))) changed++;
    }
  }));
  observer?.retagged(name, add, retagged.map(entity => entity.id));
  if (!result.ok) return {success: false, error: result.error.message};
  return changed ? {success: true, result: changed} : none;
}
