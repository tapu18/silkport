import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CommandParser, compileMacroTemplate, type CommandTreeNode } from "@je2be/core";
import { COMMAND_LIMIT_RULE, defaultExecutionBudget, executeCommand, FORK_LIMIT_RULE, functionCall, JAVA_COMMAND_LIMIT, LineClosures, RuntimeState, scheduledFunctionCalls, type CommandIR, type EntityHint, type ExecutionHost, type RuntimeEntity } from "@je2be/core/host";
import { paths } from "./paths.ts";
import { selectorParser } from "./scenario/entity-nbt-selector.ts";
import { loadScenarios, readGolden } from "./scenario/load.ts";

// コマンド数と分岐の上限（#2238）。Java で記録したシナリオを Script API のないホストで動かし、どの上限でも同じ所で止まること。

const parse = selectorParser();
const templates = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
function line(source: string): CommandIR {
  if (!source.startsWith("$")) return parse(source);
  const compiled = compileMacroTemplate(templates, source, "26.3");
  if (!compiled.ok) throw new Error(`${source}: ${compiled.reason}`);
  return compiled.ir;
}

it.each([["interpreter", 0], ["closures", undefined], ["closures that go back to the interpreter", 2]] as const)("stops where Java does at every limit: %s", (_, depth) => {
  const scenario = loadScenarios().find(({id}) => id === "datapack/command-limits")!, {functions, functionTags} = scenario.datapack!;
  const rules = new Map([[COMMAND_LIMIT_RULE, JAVA_COMMAND_LIMIT], [FORK_LIMIT_RULE, JAVA_COMMAND_LIMIT]]);
  const markers = [1, 2, 3, 4, 5].map((n): RuntimeEntity => ({id: `${n}`, type: "minecraft:marker", tags: ["m", `m${n}`], position: [n, -50, 1], rotation: [0, 0], dimension: "minecraft:overworld", eyeHeight: 0}));
  const state = new RuntimeState({
    entities: (hint?: EntityHint) => markers.filter(({tags}) => !hint || !hint.playersOnly && hint.tags.every(tag => tags.includes(tag))),
    entityById: (id: string) => markers.find(marker => marker.id === id),
    gameRule: (name: string) => rules.get(name), keepGameRule: (name: string, value: number) => { rules.set(name, value); }, unsupportedLine: (error: string, source: string) => { throw Error(`${source}: ${error}`); },
  } as unknown as ExecutionHost);
  for (const [id, lines] of Object.entries(functions)) state.functions.set(id, lines.map(line));
  for (const [id, {values}] of Object.entries(functionTags!)) state.functionTags.set(id, values as string[]);
  const closures = depth === 0 ? undefined : state.closures = new LineClosures(state, depth);
  const run = (ir: CommandIR) => executeCommand(state, ir, {...defaultExecutionBudget, commands: rules.get(COMMAND_LIMIT_RULE)!, forks: rules.get(FORK_LIMIT_RULE)!});
  for (const source of scenario.setup) if (!source.startsWith("summon ")) run(parse(source));
  for (const action of scenario.actions) {
    if ("run" in action) run(parse(action.run));
    if ("ticks" in action) for (let i = 0; i < action.ticks; i++) {
      for (const id of state.functionTags.get("minecraft:tick")!) run(functionCall(id));
      for (const {ir} of scheduledFunctionCalls(state)) run(ir);
    }
  }
  expect(Object.fromEntries(state.scores.objectives.get("n")!)).toEqual(readGolden(scenario)!.state.scores!.n);
  expect(closures?.entered).not.toBe(0);
});
