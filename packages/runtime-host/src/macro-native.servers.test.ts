import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadScenarios, readGolden } from "../../bridge/src/scenario/load.ts";
import { runBedrockRuntimeActions } from "../../bridge/src/scenario/load-tick.ts";
import { repoRoot } from "../../bridge/src/paths.ts";

it("executes native macro tag/tp and a macro team add in the product pack", async () => {
  const scenario = loadScenarios().find(s => s.id === "datapack/macro-shapes")!;
  const {java} = JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as {java: {version: string}};
  const {state, log} = await runBedrockRuntimeActions(scenario, java.version);
  const golden = readGolden(scenario)!.state;
  expect(state.entities).toEqual(golden.entities);
  expect(state.entityPoses).toEqual(golden.entityPoses);
  expect(state.storage?.["m2:shapes"]).toEqual(golden.storage?.["m2:shapes"]);
  const warnings = log.filter(line => line.includes("[je2be] NO_BE_COMMAND "));
  expect(warnings).toEqual([]);
  // Values that change the command's shape keep their function from running, and the log names the line and the value (#615).
  const rejected = log.flatMap(line => /\[je2be\] FUNCTION_PREPARATION function (.*: macro value .*)$/.exec(line.trimEnd())?.[1] ?? []);
  expect(rejected).toEqual([
    'm2:shapes/team_add: macro value changes argument boundaries (brigadier:string): shape_b "B" (line 2)',
    "m2:shapes/storage_path: macro value changes argument boundaries (minecraft:nbt_path): obj.v 2 (line 2)",
    "m2:shapes/positioned: macro value matches a literal and changes command shape (minecraft:vec3): as @s (line 2)",
  ]);
});
