// `spreadplayers`（#1941）。BE の同名の命令は、間隔が範囲 − 1 を超えると失敗し、1 マス高い所に置き、足場にできるブロックも Java と違う。
// そのため散る先はランタイムで決め、1体ずつ `tp` を BE に委譲する（docs/findings/05-コマンドの意味の違い/1941-spreadplayers.md）。
import type { CommandIR, ParsedNode } from "../../command/parser.ts";
import type { Frame, RuntimeState } from "../../runtime/command.ts";
import { dimensionId, entityTarget, selectRuntimeEntities, type ExecutionContext, type Position } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import type { CapabilityInput, CapabilityResult } from "../capability.ts";
import { teleportSelf } from "./native-targets.ts";

/** Java gives up after this many rounds. */
const ROUNDS = 10_000;
/** What one command may cost in Bedrock's script engine: pairs of points compared, and columns of blocks read. */
export const SPREAD_LIMITS = {pairs: 400_000, columns: 2_000} as const;
/** The densest that equal discs can lie in a plane. */
const PACKING = Math.PI / Math.sqrt(12);

export interface SpreadRequest {
  center: readonly [x: number, z: number];
  distance: number;
  range: number;
  count: number;
  random: () => number;
  /** Where an entity stands in a block column, or undefined where Java puts none. */
  surface: (x: number, z: number) => number | undefined;
}

/**
 * Random places within `range` of the center on each axis, at least `distance` apart before each moves to the middle of
 * its block. Points that are too close push each other away, and when none is, those without a floor are drawn again.
 */
export function spreadPoints({center: [cx, cz], distance, range, count, random, surface}: SpreadRequest): Position[] | undefined {
  // Discs of half the distance around the points do not overlap, and lie in the area that is wider by that half.
  if (count * Math.PI * distance ** 2 / 4 > PACKING * (2 * range + distance) ** 2) return;
  const draw = (): [number, number] => [cx + (random() * 2 - 1) * range, cz + (random() * 2 - 1) * range];
  const clamp = (value: number, middle: number) => Math.max(middle - range, Math.min(middle + range, value));
  const points = Array.from({length: count}, draw);
  const columns = new Map<string, number | undefined>();
  const floor = ([x, z]: readonly [number, number]): number | undefined => {
    const bx = Math.floor(x), bz = Math.floor(z), key = `${bx} ${bz}`;
    if (!columns.has(key)) columns.set(key, surface(bx, bz));
    return columns.get(key);
  };
  const compared = distance > 0 ? count * count : 0;
  for (let round = 0, pairs = 0; round < ROUNDS && pairs <= SPREAD_LIMITS.pairs && columns.size <= SPREAD_LIMITS.columns; round++, pairs += compared) {
    let moved = false;
    if (compared) for (const [i, point] of points.entries()) {
      let near = 0, dx = 0, dz = 0;
      for (const [j, other] of points.entries()) {
        if (i === j) continue;
        const x = other[0] - point[0], z = other[1] - point[1];
        if (x * x + z * z >= distance * distance) continue;
        near++;
        dx += x;
        dz += z;
      }
      if (near) {
        const length = Math.hypot(dx, dz);
        if (length > 0) { point[0] -= dx / length; point[1] -= dz / length; } else points[i] = draw();
        moved = true;
      }
      const at = points[i]!, x = clamp(at[0], cx), z = clamp(at[1], cz);
      if (x !== at[0] || z !== at[1]) { points[i] = [x, z]; moved = true; }
    }
    if (!moved) for (const [i, point] of points.entries()) if (floor(point) === undefined) { points[i] = draw(); moved = true; }
    if (!moved) return points.map(point => [Math.floor(point[0]) + 0.5, floor(point)!, Math.floor(point[1]) + 0.5]);
  }
}

const argument = (nodes: readonly ParsedNode[], name: string) => nodes.find(node => node.kind === "argument" && node.name === name);
const numberOf = (node: ParsedNode | undefined): number | undefined => node?.value?.kind === "number" ? node.value.value : undefined;

function readSpread(ir: CommandIR) {
  const command = ir.command;
  if (command?.name !== "spreadplayers") return;
  const [center, distance, range, under, teams, targets] = ["center", "spreadDistance", "maxRange", "maxHeight", "respectTeams", "targets"].map(name => argument(command.nodes, name));
  const target = entityTarget(targets?.value), apart = numberOf(distance), within = numberOf(range);
  if (center?.value?.kind !== "coordinates" || apart === undefined || within === undefined || teams?.value?.kind !== "bool" || !target) return;
  return {center, distance: apart, range: within, under: numberOf(under), teams: teams.value.value, target};
}

/** Java centers X and Z tokens without a decimal point, each by itself. */
function resolveCenter(node: ParsedNode, source: string, context: ExecutionContext): [number, number] {
  const tokens = source.slice(node.start, node.end).split(" "), {value} = node;
  if (value?.kind !== "coordinates") throw Error("spreadplayers without a center");
  return value.coordinates.map((coordinate, i) => coordinate.kind === "relative" ? context.position[i * 2]! + coordinate.value
    : coordinate.value + (/^-?\d+$/.test(tokens[i] ?? "") ? 0.5 : 0)) as [number, number];
}

const TEAMS = "respectTeams true: the runtime does not keep who joined a team";

export const spreadPlayersRuntime = {
  assess(input: CapabilityInput): CapabilityResult {
    const line = input.status === "parsed" ? readSpread(input.ir) : undefined;
    return {status: line && !line.teams ? "runtime" : "unsupported", reason: line?.teams ? TEAMS : "spreadplayers", warnings: [], requiredContext: []};
  },
  /** Java returns the number of entities, and moves none unless it finds a place for all. */
  *execute(state: RuntimeState, ir: CommandIR, context: ExecutionContext): Frame<ExecutionResult> {
    const line = readSpread(ir), landing = state.host?.readLanding;
    if (!line || line.teams) return {success: false, error: `unsupported spreadplayers: ${TEAMS}`};
    if (!landing) return {success: false, error: "unsupported spreadplayers: host cannot read block columns"};
    const entities = selectRuntimeEntities(state, context, line.target);
    if (!Array.isArray(entities)) return entities;
    if (!entities.length) return {success: false, error: "no entity was found"};
    const dimension = dimensionId(context.dimension);
    const places = spreadPoints({
      center: resolveCenter(line.center, ir.source, context), distance: line.distance, range: line.range, count: entities.length,
      random: state.host?.random ?? Math.random, surface: (x, z) => landing(dimension, x, z, line.under),
    });
    if (!places) return {success: false, error: `could not spread ${entities.length} entities`};
    let last: ExecutionResult | undefined;
    for (const [i, {id}] of entities.entries()) {
      const moved: ExecutionResult = yield {kind: "native", ...teleportSelf(places[i]!), context: {...context, executor: id}};
      if (!moved.success) last = moved;
    }
    return last ?? {success: true, result: entities.length};
  },
};
