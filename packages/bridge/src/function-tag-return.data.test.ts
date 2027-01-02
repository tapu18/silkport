import { expect, it } from "vitest";
import { nbtToPlain } from "@je2be/core";
import { executeCommand, LineClosures, RuntimeState, type ExecutionHost, type RuntimeEntity } from "@je2be/core/host";
import { selectorParser } from "./scenario/entity-nbt-selector.ts";
import { loadScenarios, readGolden } from "./scenario/load.ts";

// 関数タグの結果と止まる所（#1653）が Java の記録と同じになること。行を解釈したときと、クロージャに組み立てたときの両方で確かめる。

const parse = selectorParser();
const scenario = loadScenarios().find(({id}) => id === "datapack/function-tag-return")!;
const entities = [2, 4].map((x): RuntimeEntity => ({id: `e${x}`, type: "minecraft:marker", tags: ["t_two"], position: [x, -50, 2], rotation: [0, 0], dimension: "minecraft:overworld", eyeHeight: 0}));

it.each(["interpreted", "closures"])("matches the Java golden data: %s", mode => {
  const state = new RuntimeState({entities: () => entities, entityById: (id: string) => entities.find(e => e.id === id), unsupportedLine: () => {}} as unknown as ExecutionHost);
  const {functions, functionTags} = scenario.datapack!;
  for (const [id, lines] of Object.entries(functions)) state.functions.set(id, lines.map(parse));
  for (const [id, {values}] of Object.entries(functionTags!)) state.functionTags.set(id, values.flatMap(value => typeof value === "string" ? [value] : state.functions.has(value.id) ? [value.id] : []));
  const closures = mode === "closures" ? state.closures = new LineClosures(state) : undefined;
  for (const line of scenario.setup) if (!line.startsWith("summon ")) executeCommand(state, parse(line));
  for (const action of scenario.actions) if ("run" in action) executeCommand(state, parse(action.run));
  expect({
    scores: {r: Object.fromEntries(state.scores.objectives.get("r")!)},
    storage: {"t:tags": nbtToPlain(state.storage.get("t:tags"))},
  }).toEqual(readGolden(scenario)!.state);
  if (closures) expect(closures.entered).toBeGreaterThan(0);
});
