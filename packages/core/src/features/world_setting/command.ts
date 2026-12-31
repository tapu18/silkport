import type { CommandIR } from "../../command/parser.ts";
import type { ExecutionContext } from "../../runtime/context.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import type { CapabilityInput, CapabilityResult } from "../capability.ts";
import type { Difficulty } from "../damage/types.ts";
import { gameRuleSetting, gameRuleSettingResult, isGameRuleQuery } from "../game_rule/command.ts";
import { readTimeChange, timeChange } from "../time/change.ts";
import { isWorldTimeQuery } from "../time/query.ts";

type Command = NonNullable<CommandIR["command"]>;

/** In Java's order: `difficulty` returns the index. */
const difficulties: readonly Difficulty[] = ["peaceful", "easy", "normal", "hard"];

const isDifficultyQuery = (command: Command): boolean => command.name === "difficulty" && !command.nodes.length;

/** `difficulty` without an argument, which BE does not have (#1942). */
export const difficultyRuntime = {
  assess(input: CapabilityInput): CapabilityResult {
    const runtime = input.status === "parsed" && input.ir.command !== undefined && isDifficultyQuery(input.ir.command);
    return {status: runtime ? "runtime" : "unsupported", reason: "difficulty query", warnings: [], requiredContext: []};
  },
  execute(state: RuntimeState): ExecutionResult {
    const difficulty = state.host?.difficulty?.();
    return difficulty ? {success: true, result: difficulties.indexOf(difficulty)} : {success: false, error: "difficulty host is unavailable"};
  },
};

/** Whether the line reads a setting of the world, which earlier commands of a chain may have changed. */
export const isWorldSettingQuery = (command: Command): boolean => isGameRuleQuery(command) || isWorldTimeQuery(command) || isDifficultyQuery(command);

/** Java returns the duration, or -1 when the command leaves it to the game. */
function weatherResult(command: Command): number {
  const duration = command.nodes.find(node => node.name === "duration")?.value;
  return duration?.kind === "time" ? duration.ticks : -1;
}

/** Whether {@link worldSetting} knows Java's result of a delegated command. */
export const isWorldSetting = (command: Command): boolean =>
  gameRuleSettingResult(command) !== undefined || readTimeChange(command) !== undefined || command.name === "weather"
  || command.name === "difficulty" && !isDifficultyQuery(command);

/**
 * Java's outcome of a delegated command that changes a setting of the world, which BE's `runCommand` does not report.
 * Call it before the delegation, and `after` once BE has run the command. With a `failure`, do not delegate.
 */
export function worldSetting(state: RuntimeState, ir: CommandIR, context: ExecutionContext): {failure: ExecutionResult} | {after: () => ExecutionResult} | undefined {
  const {command} = ir;
  switch (command?.name) {
    case "gamerule": {
      const outcome = gameRuleSetting(state, ir);
      return outcome && {after: () => outcome};
    }
    case "time": return timeChange(state, ir, context);
    case "weather": return {after: () => ({success: true, result: weatherResult(command)})};
    case "difficulty": {
      const same = state.host?.difficulty?.() === command.nodes[0]?.name;
      return {after: () => same ? {success: false, error: "the difficulty did not change"} : {success: true, result: 0}};
    }
  }
}
