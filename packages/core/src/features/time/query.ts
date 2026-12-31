import type { CommandIR } from "../../command/parser.ts";
import type { CapabilityInput, CapabilityResult } from "../capability.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { dimensionId, type ExecutionContext } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import { END_CLOCK as END, OVERWORLD_CLOCK as OVERWORLD } from "./change.ts";

type Command = NonNullable<CommandIR["command"]>;
/** `clock` is the one `time of` names; without it Java reads the default clock of the dimension. */
type TimeQuery = {kind: "gametime" | "daytime" | "day"} | {kind: "time"; clock?: string}
  | {kind: "timeline"; clock?: string; period: number | undefined; repetition: boolean};

const clocks = new Set([OVERWORLD, END]);
/** The period of Java 26.3's timelines (`data/minecraft/timeline`), all of the overworld clock. `early_game` does not repeat. */
const timelines: ReadonlyMap<string, number | undefined> = new Map([
  ["minecraft:day", 24000], ["minecraft:villager_schedule", 24000], ["minecraft:moon", 192000], ["minecraft:early_game", undefined],
]);

function readTimeQuery(command: Command | undefined): TimeQuery | undefined {
  if (command?.name !== "time") return;
  let nodes = command.nodes, clock: string | undefined;
  if (nodes[0]?.name === "of") {
    const value = nodes[1]?.value;
    if (value?.kind !== "resource" || !clocks.has(value.id)) return;
    clock = value.id;
    nodes = nodes.slice(2);
  }
  const [query, option, repetition] = nodes;
  if (query?.name !== "query" || !option || nodes.length > 3) return;
  const of = clock === undefined ? {} : {clock};
  if (option.kind === "literal") {
    if (repetition) return;
    // BE has no clock of the End.
    if (option.name === "time") return clock === END ? undefined : {kind: "time", ...of};
    return clock === undefined && (option.name === "gametime" || option.name === "daytime" || option.name === "day") ? {kind: option.name} : undefined;
  }
  const timeline = option.value;
  if (timeline?.kind !== "resource" || !timelines.has(timeline.id)) return;
  return {kind: "timeline", ...of, period: timelines.get(timeline.id), repetition: repetition !== undefined};
}

/** Whether the line reads the world's time, which earlier commands of a chain may have changed. */
export const isWorldTimeQuery = (command: Command): boolean => {
  const query = readTimeQuery(command);
  return query !== undefined && query.kind !== "gametime";
};

const intMax = 2_147_483_647;

/**
 * `time query` (#737, #829). BE's `runCommand` returns only the success count, so a delegated query stores 1, and BE has
 * no timelines. The runtime answers instead:
 * - gametime is the runtime's logical tick, the clock `schedule` counts on. It is saved with the schedule state and
 *   resumes after a restart, so the gap between a query and a scheduled call matches the schedule delay even when BE
 *   ticks the world while the runtime is not running. It starts at 0 in a converted world, not at Java's game time.
 * - daytime and day (before Java 26.1) read BE's world time through the host.
 * - time and timelines (since Java 26.1) read the overworld clock, which is BE's world time. As in Java, a query fails
 *   where the dimension has no clock (the Nether) or the timeline belongs to another clock (the End).
 */
export const timeQueryRuntime = {
  assess(input: CapabilityInput): CapabilityResult {
    const runtime = input.status === "parsed" && readTimeQuery(input.ir.command) !== undefined;
    return {status: runtime ? "runtime" : "unsupported", reason: "time query", warnings: [], requiredContext: []};
  },
  execute(state: RuntimeState, ir: CommandIR, context: ExecutionContext): ExecutionResult {
    const query = readTimeQuery(ir.command);
    if (!query) return {success: false, error: "not a runtime time query"};
    if (query.kind === "gametime") return {success: true, result: state.schedule.tick % intMax};
    if (query.kind === "time" || query.kind === "timeline") {
      const dimension = dimensionId(context.dimension);
      const clock = query.clock ?? (clocks.has(dimension) ? dimension : undefined);
      if (!clock) return {success: false, error: "the dimension has no default clock"};
      if (clock !== OVERWORLD) return {success: false, error: query.kind === "time" ? "unsupported: BE has no clock of the End" : "the timeline is not of this clock"};
    }
    const time = state.host?.worldTime?.();
    if (!time) return {success: false, error: "world time host is unavailable"};
    const total = time.day * 24000 + time.timeOfDay;
    switch (query.kind) {
      // Java: daytime is dayTime % 24000, day is dayTime / 24000 % Integer.MAX_VALUE.
      case "daytime": return {success: true, result: time.timeOfDay % 24000};
      case "day": return {success: true, result: time.day % intMax};
      case "time": return {success: true, result: total % intMax};
      case "timeline": {
        const {period = Infinity, repetition} = query;
        return {success: true, result: (repetition ? Math.floor(total / period) : total % period) % intMax};
      }
    }
  },
};
