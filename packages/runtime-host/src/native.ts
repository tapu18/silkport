import { dimensionId, hasBedrockDimension, type ActionBarText, type CommandIR, nativeCommandLines, plainNumber, type CommandResult, type ExecutionContext, type Position } from "@je2be/core/host";
import { NATIVE_FAILED } from "./diagnostics.ts";
import { dimensionOf } from "./dimension.ts";
import type { Bounds } from "./block-writes.ts";
import { countHeld, heldTotal } from "./clear-count.ts";
import { holdTeleported } from "./exact-rotation.ts";
import { countClone, countFill } from "./fill-count.ts";
import { blockBox, fillBox, splitBox, volume, writable } from "./fill-split.ts";
import { settleTeleported } from "./above-plates.ts";
import { runTickingArea } from "./forced-areas.ts";
import { hasFrames, settleFrames } from "./frames.ts";
import { findsEntities, isReleasedKill, releaseKills } from "./held-kills.ts";
import { attempt } from "./host-result.ts";
import { mayHaveWritten, runNative } from "./host-api.ts";
import { droplessKillTarget, killTargets } from "./kill.ts";
import { noteActionBar, yieldActionBar } from "./bossbars.ts";
import { movesEntities, watchPlaces } from "./no-ai.ts";
import { spawnPending } from "./pending-markers.ts";
import { currentEntity, currentId, presentEntity } from "./replaced-entities.ts";
import { mixesSharedIds, watchRemembered, watchWaterlogged, writeSelected, type RememberedWrite } from "./remembered-blocks.ts";
import { watchLeftoverWater } from "./leftover-water.ts";
import { keepMovedPlayers } from "./nether-portals.ts";
import { watchSpectators } from "./spectators.ts";
import { watchTurns } from "./stand-pitch.ts";
import { markGive } from "./thrown-items.ts";
import { trackBlockWrite } from "./written-blocks.ts";

// BE のコマンドへの委譲（#634 で host.ts から分割）。

export type NativeCommandResolver = (source: string) =>
  NativeCommand | undefined;
/** `command` may hold several BE commands (`nativeCommandLines`). */
export type NativeCommand = {
  command: string; completion: "synchronous" | "deferred";
  /** A `fill`: its corners, Java's limit when the command runs, and whether the number of changed blocks is read. */
  fill?: {corners: readonly [Position, Position]; limit: number; count: boolean};
  /** A `clone` whose number of copied blocks is read: its source. */
  copied?: Bounds;
  /** A `clear` whose number is read: count what it removes, or for `maxCount` 0 what these players hold. */
  clear?: "removed" | {players: readonly string[]};
  /** A `stopsound` whose number is read: how many players it reaches. */
  reached?: number;
  /** A block write with `^` coordinates: the same command with the resolved ones, to know what it writes. */
  written?: string;
  /** A write that places, moves or selects blocks whose facing the pack remembers (#1341), a write of waterlogged blocks (#2223), or a `clone` with an inexact filter (#1547). */
  remembered?: RememberedWrite;
  /** A `title … actionbar` while there are boss bars: who reads what (#1847). */
  actionBar?: {texts: readonly ActionBarText[]; /** One of them sees a boss bar, so the display sends the texts together with the bars. */ withBars: boolean};
  /** A `clone` that Java refuses and Bedrock would run (`refusedOverlap`). */
  refusedOverlap?: true;
  /** A `tp` to an entity: read before it, and give the rotation after it (`followRotation`). */
  follow?: () => (() => void) | undefined;
};

export const bedrockDimension = (id: string) => dimensionId(id) === "minecraft:the_nether" ? "nether" : dimensionId(id).replace(/^minecraft:/, "");

/** BE command coordinates use decimal tokens. Integer X/Z tokens can snap to block centers. */
export function nativeNumber(value: number): string {
  const digits = plainNumber(value);
  return digits.includes(".") ? digits : digits + ".0";
}

/**
 * BE block writes with only absolute coordinates read nothing from the execution context but its dimension. They run
 * on that dimension without the `execute` prefix, which costs about three times as much per call in BDS (#648).
 */
const contextFreeCommand = (command: string): boolean => /^(?:setblock|fill|clone) [^@~^]*$/.test(command) || contextFreeRecipe(command);
/**
 * `execute … run recipe` counts one success however many players changed. Without the prefix the count is Java's result
 * (#1043). Selectors that depend on the position, and `@s`, keep the prefix.
 */
const contextFreeRecipe = (command: string): boolean => /^recipe (?:give|take) (?:@a|[^@])/.test(command) && !/[[,{](?:[xyzrc]|d[xyz]|rm)=/.test(command);

export function executeNative(context: ExecutionContext, native: NativeCommand): CommandResult {
  if (!hasBedrockDimension(context.dimension)) return {success: false, error: `unsupported dimension: ${context.dimension}`};
  if (native.refusedOverlap) return {success: false, error: "the source and destination areas of the clone overlap"};
  const {actionBar} = native;
  if (actionBar?.withBars) {
    noteActionBar(actionBar.texts, false);
    return {success: true, result: actionBar.texts.length};
  }
  const dimension = bedrockDimension(context.dimension);
  if (native.command.startsWith("tickingarea ") && native.completion === "synchronous") return runTickingArea(dimension, native.command);
  let lines = nativeCommandLines(native.command);
  const box = native.fill && blockBox(native.fill.corners);
  const boxes = box ? splitBox(box) : [];
  if (box) {
    const blocks = volume(box), {limit} = native.fill!;
    if (blocks > limit) return {success: false, error: `too many blocks in the specified area (maximum ${limit}, specified ${blocks})`};
    if (boxes.length > 1) {
      const ready = attempt(() => writable(dimension, box));
      if (!ready.ok || !ready.value) return {success: false, error: "the fill area is not loaded or is outside the world"};
      lines = boxes.flatMap(part => lines.map(line => fillBox(line, part)));
    }
  }
  const {remembered} = native;
  if (remembered && (remembered.selects || mixesSharedIds(dimension, remembered))) return writeSelected(dimension, remembered, native.command, native.fill?.limit);
  const contextFree = lines.every(contextFreeCommand);
  const source = () => {
    if (context.executor === undefined) return dimensionOf(dimension);
    // Without its prefix, a command needs nothing of the executor but that it is there.
    const executor = contextFree ? presentEntity(context.executor) : currentEntity(context.executor);
    // Java still runs the line as the killed entity. Without `@s`, the prefix has all that it takes from there.
    if (!executor?.isValid && isReleasedKill(currentId(context.executor)) && !native.command.includes("@s")) return dimensionOf(dimension);
    if (!executor?.isValid) throw Error(`executor ${context.executor} is unavailable`);
    return contextFree ? dimensionOf(dimension) : executor;
  };
  const prefix = `execute in ${dimension} positioned ${context.position.map(nativeNumber).join(" ")} rotated ${context.rotation.map(nativeNumber).join(" ")} anchored ${context.anchor}`;
  if (findsEntities(native.command)) spawnPending();
  const killTarget = droplessKillTarget(native.command, hasFrames());
  if (killTarget !== undefined) {
    const killed = attempt(() => killTargets(source(), prefix, killTarget));
    if (!killed.ok) return {success: false, error: killed.error.message};
    if (native.completion === "deferred") return {status: "unknown"};
    return killed.value > 0 ? {success: true, result: killed.value} : {success: false, error: NATIVE_FAILED};
  }
  if (findsEntities(native.command)) releaseKills();
  const commands = lines.map(line => contextFree ? line : `${prefix} run ${line}`);
  const count = native.fill?.count ? countFill(dimension, boxes, native.command) : native.copied && countClone(dimension, native.copied, native.command);
  const {clear} = native;
  if (clear && clear !== "removed") {
    // The query changes nothing, so the runtime answers it without Bedrock's command.
    const held = attempt(() => countHeld(clear.players, native.command));
    if (!held.ok) return {success: false, error: held.error.message};
    return held.value > 0 ? {success: true, result: held.value} : {success: false, error: NATIVE_FAILED};
  }
  const held = clear && attempt(heldTotal);
  const settleBlocks = trackBlockWrite(dimension, context.position, native.written ?? native.command);
  const settleRemembered = remembered && watchRemembered(dimension, remembered, native.command);
  const settleWater = remembered && watchWaterlogged(dimension, remembered, native.written ?? native.command);
  const settleLeftover = watchLeftoverWater(dimension, context.position, native.written ?? native.command, remembered?.wet ?? false);
  const settleSpectators = watchSpectators();
  const follow = native.follow?.();
  const settleTurns = watchTurns(native.command, () => context.executor === undefined ? undefined : currentEntity(context.executor));
  const settlePlaces = movesEntities(native.command) ? watchPlaces() : undefined;
  if (/(?:^|\brun )give /.test(native.command)) markGive();
  let result = runNative(source, commands[0]!, native.completion);
  let applied = mayHaveWritten(result);
  for (const command of commands.slice(1)) {
    if (!result.ok) break;
    const next = runNative(source, command, native.completion);
    if (next.ok && next.value.status === "known" && result.value.status === "known") next.value.successCount += result.value.successCount;
    applied ||= mayHaveWritten(next);
    result = next;
  }
  settleSpectators?.();
  settleTurns?.();
  if (applied) holdTeleported(dimensionOf(dimension), native.command, context, () => context.executor === undefined ? undefined : currentEntity(context.executor));
  if (applied) follow?.();
  settleBlocks?.(applied);
  // Bedrock changes nothing, and fails, where only the facing that it does not have differs.
  const turned = settleRemembered?.(applied) ?? 0;
  const watered = settleWater?.(applied) ?? 0;
  const dried = result.ok && settleLeftover?.(applied) || 0;
  if (applied && /(?:^|\brun )(?:tp|teleport) /.test(native.command)) {
    keepMovedPlayers();
    if (hasFrames()) settleFrames();
    settleTeleported(dimension, context.position, native.command);
  }
  settlePlaces?.();
  if (actionBar && result.ok) noteActionBar(actionBar.texts, true);
  else yieldActionBar(native.command);
  if (!result.ok) return {success: false, error: result.error.message};
  if (result.value.status === "unknown") return result.value;
  if (watered) return {success: true, result: watered};
  if (turned) return {success: true, result: remembered!.name === "clone" ? count || result.value.successCount || turned : turned};
  if (dried && !applied) return {success: true, result: dried};
  const left = held?.ok && result.value.successCount > 0 ? attempt(heldTotal) : undefined;
  const removed = held?.ok && left?.ok ? held.value - left.value : undefined;
  return result.value.successCount > 0
    ? {success: true, result: count !== undefined && dried ? count + dried : count || removed || native.reached || result.value.successCount}
    : {success: false, error: NATIVE_FAILED};
}

/**
 * Java terminals that can neither read nor change scoreboard values (#648): block writes, particles shown to the
 * default or named viewers, and `tag` and `tp` that name no entity but `@s` (#1365). Their BE delegate is a translation of
 * the same line. Delegating one needs no score projection first; the next projection writes the same final values, and
 * nothing reads BE scores between two projections in the same synchronous callback. A `tp` must stay in the dimension:
 * BE loses an entity sent to an unloaded chunk of another one at once, and then its scores cannot be written. Within the
 * dimension it takes them until the callback ends (score-blind-tp.servers.test.ts).
 */
export function scoreBlindTerminal(command: NonNullable<CommandIR["command"]>, context: ExecutionContext): boolean {
  const {name, nodes} = command;
  if (["setblock", "fill", "clone"].includes(name)) return true;
  if (name === "particle") return !nodes.some(node => node.value?.kind === "selector");
  const teleport = name === "tp" || name === "teleport";
  if (!teleport && name !== "tag") return false;
  if (nodes.some(({value}) => value?.kind === "name" || value?.kind === "selector" && (value.selector.variable !== "s" || value.selector.arguments.length > 0))) return false;
  return !teleport || staysInDimension(context);
}
function staysInDimension({executor, dimension}: ExecutionContext): boolean {
  if (executor === undefined) return false;
  const current = attempt(() => presentEntity(executor)?.dimension.id);
  return current.ok && current.value === `minecraft:${bedrockDimension(dimension)}`;
}
