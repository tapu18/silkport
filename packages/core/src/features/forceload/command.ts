// `forceload`（#462・#684）。BE のコマンドブロックに残すのは、静的に決まる 100 チャンク未満の範囲だけ。ランタイムは実行時の位置で
// 絶対座標に直し、tickingarea の上限に収まる部分ごとに委譲する。
import type { ArgumentValue } from "../../command/arguments.ts";
import type { CommandIR, ParsedNode } from "../../command/parser.ts";
import type { Frame, RuntimeState } from "../../runtime/command.ts";
import type { ExecutionContext } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import type { CapabilityInput, CapabilityResult } from "../capability.ts";

/** Chunk coordinates, both ends included. */
export interface ChunkArea { minX: number; minZ: number; maxX: number; maxZ: number }
type Column = readonly [x: number, z: number];

/** Bedrock refuses a `tickingarea` of 100 chunks (`poc/command-forms/results.json`). */
export const TICKING_AREA_CHUNKS = 99;
/** Java's own limit for one `forceload`. */
export const FORCELOAD_CHUNKS = 256;
const WORLD_EDGE = 30_000_000;

/** Starts the warning for a `forceload` that adds or removes ticking areas. */
export const forceloadAreaLoss = "tickingarea は最大10領域。重複や部分解除は Java の forceload と異なる";

/** The warning for `forceload remove all`. */
export const forceloadClearLoss = "remove_all は変換器以外の tickingarea も削除する";

export const areaChunks = ({minX, minZ, maxX, maxZ}: ChunkArea): number => (maxX - minX + 1) * (maxZ - minZ + 1);

function chunkArea(from: Column, to: Column): ChunkArea {
  const [[x1, z1], [x2, z2]] = [from, to].map(column => column.map(value => Math.floor(value / 16)) as unknown as Column) as [Column, Column];
  return {minX: Math.min(x1, x2), minZ: Math.min(z1, z2), maxX: Math.max(x1, x2), maxZ: Math.max(z1, z2)};
}

/**
 * Parts that one ticking area can hold each, as strips across the longer side. Up to Java's limit there are at most
 * three. The same area always gives the same parts, so `remove` finds the areas that `add` made.
 */
export function splitArea(area: ChunkArea): ChunkArea[] {
  if (areaChunks(area) <= TICKING_AREA_CHUNKS) return [area];
  const width = area.maxX - area.minX + 1, depth = area.maxZ - area.minZ + 1;
  const [min, max] = width >= depth ? ["minX", "maxX"] as const : ["minZ", "maxZ"] as const;
  const step = Math.floor(TICKING_AREA_CHUNKS / Math.min(width, depth));
  const parts: ChunkArea[] = [];
  for (let start = area[min]; start <= area[max]; start += step) parts.push({...area, [min]: start, [max]: Math.min(start + step - 1, area[max])});
  return parts;
}

/** The name of the ticking area for a range, from which `remove` finds it again. */
export const tickingAreaName = ({minX, minZ, maxX, maxZ}: ChunkArea): string =>
  `je2be_fl_${[minX, minZ, maxX, maxZ].map(n => n < 0 ? `n${-n}` : `p${n}`).join("_")}`;

/** The range in a name of `tickingAreaName`. */
export function namedTickingArea(name: string): ChunkArea | undefined {
  if (!/^je2be_fl(?:_[np]\d+){4}$/.test(name)) return;
  const [minX, minZ, maxX, maxZ] = name.split("_").slice(2).map(part => part.startsWith("n") ? -Number(part.slice(1)) : Number(part.slice(1))) as [number, number, number, number];
  return {minX, minZ, maxX, maxZ};
}

type Coordinates = Extract<ArgumentValue, {kind: "coordinates"}>["coordinates"];
type Forceload = {operation: "add" | "remove"; from: Coordinates; to: Coordinates};

/** `forceload add|remove` with its corners. Undefined for `query` and `remove all`. */
export function readForceload(nodes: readonly ParsedNode[]): Forceload | undefined {
  const operation = nodes[0]?.name;
  const [from, to] = ["from", "to"].map(name => nodes.find(node => node.kind === "argument" && node.name === name)?.value);
  if (operation !== "add" && operation !== "remove" || from?.kind !== "coordinates" || to && to.kind !== "coordinates") return;
  const line: Forceload = {operation, from: from.coordinates, to: to?.coordinates ?? from.coordinates};
  return [...line.from, ...line.to].some(({kind}) => kind === "local") ? undefined : line;
}

/** The chunks of a line without relative coordinates. */
export function writtenArea({from, to}: Forceload): ChunkArea | undefined {
  if ([...from, ...to].some(({kind}) => kind !== "absolute")) return;
  return chunkArea(...[from, to].map(corner => corner.map(({value}) => value) as unknown as Column) as [Column, Column]);
}

/** Java rounds the resolved position down to a block. */
const resolveColumn = ([x, z]: Coordinates, {position}: ExecutionContext): Column =>
  ([[x!, position[0]], [z!, position[2]]] as const).map(([{kind, value}, origin]) => Math.floor(kind === "relative" ? origin + value : value)) as unknown as Column;

const fail = (error: string): ExecutionResult => ({success: false, error});

/** `forceload add|remove` of one part, which the runtime's own rewrite turns into a BE command. */
function partCommand(operation: Forceload["operation"], {minX, minZ, maxX, maxZ}: ChunkArea): {command: NonNullable<CommandIR["command"]>; source: string} {
  let source = `forceload ${operation}`;
  const nodes: ParsedNode[] = [{kind: "literal", name: operation, start: 10, end: source.length}];
  for (const [name, corner] of [["from", [minX * 16, minZ * 16]], ["to", [maxX * 16 + 15, maxZ * 16 + 15]]] as const) {
    const start = source.length + 1;
    source += ` ${corner.join(" ")}`;
    nodes.push({kind: "argument", name, parser: "minecraft:column_pos", start, end: source.length,
      value: {kind: "coordinates", coordinates: corner.map(value => ({kind: "absolute", value}))}});
  }
  return {source, command: {name: "forceload", nodes}};
}

/** Without the stores of the line, whose result the host would otherwise call unknown. */
const clearCommand: ReturnType<typeof partCommand> = {source: "forceload remove all", command: {name: "forceload", nodes: [
  {kind: "literal", name: "remove", start: 10, end: 16}, {kind: "literal", name: "all", start: 17, end: 20},
]}};

function readRuntime({command}: CommandIR): Forceload | "all" | undefined {
  if (command?.name !== "forceload") return;
  return command.nodes[0]?.name === "remove" && command.nodes[1]?.name === "all" ? "all" : readForceload(command.nodes);
}

function warnings(line: Forceload | "all"): string[] {
  if (line === "all") return [forceloadClearLoss];
  const area = writtenArea(line);
  if (area && areaChunks(area) > FORCELOAD_CHUNKS) return [];
  const parts = area ? splitArea(area).length : 1;
  return [forceloadAreaLoss + (parts > 1 ? `。この範囲は${parts}領域に分ける` : "")];
}

/**
 * `forceload add|remove` (#684). Java counts the chunks that change; the host counts the chunks of the ticking areas
 * that were added or removed, and the saved ones that a removal hit (#1960). `query` has no counterpart: scripts cannot
 * list the areas that commands added.
 */
export const forceloadRuntime = {
  assess(input: CapabilityInput): CapabilityResult {
    const line = input.status === "parsed" ? readRuntime(input.ir) : undefined;
    return {status: line ? "runtime" : "unsupported", reason: "forceload", requiredContext: [], warnings: line ? warnings(line) : []};
  },
  *execute(_state: RuntimeState, ir: CommandIR, context: ExecutionContext): Frame<ExecutionResult> {
    const line = readRuntime(ir);
    if (!line) return fail("not a runtime forceload");
    if (line === "all") return yield {kind: "native", ...clearCommand, context};
    const corners = [line.from, line.to].map(corner => resolveColumn(corner, context)) as [Column, Column];
    if (corners.flat().some(value => value < -WORLD_EDGE || value >= WORLD_EDGE)) return fail("that position is out of this world");
    const area = chunkArea(...corners), chunks = areaChunks(area);
    if (chunks > FORCELOAD_CHUNKS) return fail(`too many chunks in the specified area (maximum ${FORCELOAD_CHUNKS}, but specified ${chunks})`);
    let total = 0;
    let last: ExecutionResult = fail("no chunks changed");
    for (const part of splitArea(area)) {
      last = yield {kind: "native", ...partCommand(line.operation, part), context};
      if (last.success) total += last.result;
    }
    return total ? {success: true, result: total} : last;
  },
};
