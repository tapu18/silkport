import { countsBlocks, readsResult, resolvePosition, type CommandIR, type ExecutionContext, type ExecutionHost, type Position } from "@je2be/core/host";
import type { Bounds } from "./block-writes.ts";
import { blockBox } from "./fill-split.ts";

/** The source and destination of a `clone`, and the shift between them. */
export function cloneArea([a, b, destination]: readonly Position[]): {box: Bounds; to: Bounds; shift: Position} {
  const box = blockBox([a!, b!]), shift = destination!.map((n, axis) => n - box.from[axis]!) as Position;
  return {box, to: {from: destination!, to: box.to.map((n, axis) => n + shift[axis]!) as Position}, shift};
}
export const overlaps = (a: Bounds, b: Bounds): boolean => a.from.every((n, axis) => n <= b.to[axis]! && b.from[axis]! <= a.to[axis]!);

const resolvedArea = (nodes: NonNullable<CommandIR["command"]>["nodes"], context: ExecutionContext, source: string, host?: ExecutionHost) =>
  cloneArea(["begin", "end", "destination"]
    .map(argument => resolvePosition(nodes.find(node => node.name === argument)!, source, context, host).map(Math.floor) as Position));

/** The source of a `clone` when the line reads how many blocks it copies (#1102). */
export const copiedArea = (command: NonNullable<CommandIR["command"]>, context: ExecutionContext, source: string, host?: ExecutionHost): {copied?: Bounds} =>
  command.name === "clone" && readsResult(source) && countsBlocks(command) ? {copied: resolvedArea(command.nodes, context, source, host).box} : {};

/**
 * Whether Java refuses a `clone … filtered` or `clone … masked` because its areas overlap. Bedrock refuses only
 * `replace` there, and copies with the other two (#1587).
 */
export function refusedOverlap({name, nodes}: NonNullable<CommandIR["command"]>, context: ExecutionContext, source: string, host?: ExecutionHost): {refusedOverlap?: true} {
  const modes = new Set(name === "clone" ? nodes.filter(node => node.kind === "literal").map(node => node.name) : []);
  if (!modes.has("filtered") && !modes.has("masked") || modes.has("force") || modes.has("move")) return {};
  const {box, to} = resolvedArea(nodes, context, source, host);
  return overlaps(box, to) ? {refusedOverlap: true} : {};
}
