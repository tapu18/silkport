import { irGrammarVersion } from "../../command/ir-codec.ts";
import { isEarlierJavaRelease } from "../../command/java-release.ts";
import type { CommandIR } from "../../command/parser.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { dimensionId, type ExecutionContext } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";

type Command = NonNullable<CommandIR["command"]>;

export const OVERWORLD_CLOCK = "minecraft:overworld", END_CLOCK = "minecraft:the_end";
const changes = ["set", "add", "pause", "resume"] as const;
/** `clock` is the one `time of` names; without it Java 26.1 and later change the default clock of the dimension. */
type TimeChange = {kind: typeof changes[number]; clock?: string};

export function readTimeChange(command: Command): TimeChange | undefined {
  if (command.name !== "time") return;
  let nodes = command.nodes, clock: string | undefined;
  if (nodes[0]?.name === "of") {
    const value = nodes[1]?.value;
    if (value?.kind !== "resource") return;
    clock = value.id;
    nodes = nodes.slice(2);
  }
  const kind = changes.find(name => name === nodes[0]?.name);
  return kind && {kind, ...(clock !== undefined && {clock})};
}

/**
 * Java's outcome of a delegated `time set|add|pause|resume` (#1942). BE's `runCommand` returns only the success count.
 * Call before the delegation: since Java 26.3, setting the time a clock already has and pausing a paused clock fail, and
 * BE reports a success for them. A `failure` is known without BE: BE would change its only clock from any dimension.
 */
export function timeChange(state: RuntimeState, ir: CommandIR, context: ExecutionContext): {failure: ExecutionResult} | {after: () => ExecutionResult} | undefined {
  const change = ir.command && readTimeChange(ir.command);
  if (!change) return;
  const failure = (error: string) => ({failure: {success: false as const, error}});
  const version = irGrammarVersion(ir), since = (release: string): boolean => !version || !isEarlierJavaRelease(version, release);
  const clocks = since("26.1"), failsUnchanged = since("26.3");
  if (clocks) {
    const dimension = dimensionId(context.dimension);
    const clock = change.clock ?? (dimension === OVERWORLD_CLOCK || dimension === END_CLOCK ? dimension : undefined);
    if (!clock) return failure("the dimension has no default clock");
    if (clock !== OVERWORLD_CLOCK) return failure(`unsupported: BE has no clock ${clock}`);
  }
  const {kind} = change, host = state.host;
  if (kind === "pause" || kind === "resume") {
    const same = failsUnchanged && host?.clockPaused?.() === (kind === "pause");
    return {after: () => same ? {success: false, error: `the clock is already ${kind}d`} : {success: true, result: 1}};
  }
  const total = (): number | undefined => {
    const time = host?.worldTime?.();
    return time && time.day * 24000 + time.timeOfDay;
  };
  const before = total();
  return {after: () => {
    const now = total();
    if (now === undefined) return {success: false, error: "world time host is unavailable"};
    if (failsUnchanged && kind === "set" && now === before) return {success: false, error: "the clock is already at this time"};
    // Before Java 26.1, the result is the time of day.
    return {success: true, result: clocks ? now : now % 24000};
  }};
}
