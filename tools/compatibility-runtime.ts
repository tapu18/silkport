import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gameRuleByJavaName, unsupportedGameRuleEffect, type CommandIR } from "@je2be/core";
import { readFunctionLines } from "@je2be/converter";
import { loadScenarios, readGolden } from "../packages/bridge/src/scenario/load.ts";
import { afterRestart, commands } from "../packages/bridge/src/scenario/runtime-host/advancement.ts";
import type { Scenario } from "../packages/bridge/src/scenario/types.ts";

/** Runs every scenario on BDS and compares it with Java's record. */
export const bedrockScenarioTest = "packages/bridge/src/scenario/scenarios.servers.test.ts";
const bedrockMarker = "checkBedrockGolden(s)";
/** The open issue of the `command` family. It takes on shapes the runtime evaluates and no test compares with Java. */
export const commandFamilyIssue = 179;
/** The open issue about game rules without a Bedrock counterpart. */
const gameRuleEffectIssue = 360;

/** Whether the BDS scenario test compares this scenario after conversion, on the runtime. */
export function runsOnBedrock(scenario: { bedrockRuntime?: string; bedrockPending?: string }): boolean {
  return Boolean(scenario.bedrockRuntime) && !scenario.bedrockPending;
}

/** Fail when the test behind every "compared on BDS" row was renamed or no longer compares. */
export function verifyBedrockScenarioTest(root: string): void {
  const file = join(root, bedrockScenarioTest);
  if (!existsSync(file)) throw new Error(`BDS scenario test ${bedrockScenarioTest} does not exist`);
  if (!readFileSync(file, "utf8").includes(bedrockMarker)) throw new Error(`BDS scenario test ${bedrockScenarioTest} no longer contains "${bedrockMarker}"`);
}

/** Command lines the runtime executes on BDS in a test that compares the result with Java's record. */
export interface RuntimeEvidence {
  /** The file that defines the lines. */
  source: string;
  test: string;
  lines: string[];
}

/** Tests outside `scenarios/` that run lines through the runtime on BDS and compare them with Java's record. */
const otherTests: readonly (RuntimeEvidence & { golden: string })[] = [
  { source: "packages/bridge/src/scenario/runtime-host/advancement.ts", test: "packages/runtime-host/src/advancement.servers.test.ts",
    golden: "packages/runtime-host/src/advancement.java.json", lines: [...commands, ...afterRestart] },
];

type Scores = Record<string, Record<string, number>>;

/** A line proves nothing about its shape when its own stored result differs from Java, or when Java itself failed it. */
function provesNothing(line: string, knownDiffs: Record<string, string>, java: Scores): boolean {
  return [...line.matchAll(/\bstore (result|success) score (\S+) (\S+)/g)].some(([, kind, holder, objective]) =>
    `scores.${objective}.${holder}` in knownDiffs || kind === "success" && java[objective!]?.[holder!] === 0);
}

/** The lines BDS runs: datapack functions and actions. `setup` is not among them, since the converter gets a world Java already set up. */
function executedLines(scenario: Scenario & { id: string }, java: Scores): string[] {
  const functions = Object.entries(scenario.datapack?.functions ?? {}).flatMap(([name, lines]) => {
    const read = readFunctionLines(lines.join("\n"));
    if (!read.ok) throw new Error(`Runtime scenario ${scenario.id}: ${name}: ${read.reason}`);
    return read.lines.map(line => line.text);
  });
  const actions = scenario.actions.flatMap(action => "run" in action ? [action.run] : []);
  // Macro templates ($ lines) are compiled, not parsed as a fixed shape.
  return [...functions, ...actions].filter(line => line && !line.startsWith("#") && !line.startsWith("$") && !provesNothing(line, scenario.knownDiffs ?? {}, java));
}

/**
 * Every scenario BDS compares through the runtime, without a list to keep up to date (#586). A definition under
 * `scenarios/datapack/` must be one of them, or say in `bedrockPending` why it is not.
 */
export function bedrockScenarioEvidence(root: string): RuntimeEvidence[] {
  verifyBedrockScenarioTest(root);
  const dir = join(root, "scenarios");
  return loadScenarios(dir).flatMap(scenario => {
    if (runsOnBedrock(scenario)) {
      const golden = readGolden(scenario, dir);
      if (!golden) throw new Error(`Runtime scenario ${scenario.id}: Java's record is missing`);
      return [{ source: `scenarios/${scenario.id}.json`, test: bedrockScenarioTest, lines: executedLines(scenario, golden.state.scores ?? {}) }];
    }
    if (scenario.id.startsWith("datapack/") && !scenario.bedrockPending) {
      throw new Error(`Runtime scenario ${scenario.id}: needs bedrockRuntime, or bedrockPending with the reason, to be counted in or left out of the compatibility ledger`);
    }
    return [];
  });
}

export function runtimeEvidence(root: string): RuntimeEvidence[] {
  for (const { source, test, golden } of otherTests) {
    for (const file of [source, test, golden]) if (!existsSync(join(root, file))) throw new Error(`Runtime evidence ${file} does not exist`);
    const text = readFileSync(join(root, test), "utf8");
    if (!text.includes(source.slice(source.indexOf("scenario/")))) throw new Error(`${test} no longer uses ${source}`);
  }
  return [...bedrockScenarioEvidence(root), ...otherTests.map(({ source, test, lines }) => ({ source, test, lines }))];
}

/** Why a line the runtime accepts, with Java's result, still does not reproduce its effect. Such a line is no evidence. */
export function withoutEffect(ir: CommandIR): { issue: number; reason: string } | undefined {
  const [name, value] = ir.command?.name === "gamerule" ? ir.command.nodes : [];
  const rule = name && value && gameRuleByJavaName(name.name)?.rule;
  if (!rule || rule.kept) return;
  const setting = value.value?.kind === "bool" || value.value?.kind === "number" ? value.value.value : undefined;
  const unsupported = unsupportedGameRuleEffect(rule, setting);
  return unsupported && { issue: gameRuleEffectIssue, reason: `The runtime accepts the setting with Java's result, but Bedrock's behavior does not change: ${unsupported.reason}` };
}

const shownSources = 3;

export function shapeEvidence(evidence: readonly RuntimeEvidence[], versions: { java: string; bedrock: string }): { confidence: "measured"; source: string; scope: string } {
  const sources = [...new Set(evidence.map(item => item.source))].sort();
  const tests = [...new Set(evidence.map(item => item.test))].sort();
  const more = sources.length - shownSources;
  return {
    confidence: "measured",
    source: [...sources.slice(0, shownSources), ...(more > 0 ? [`${more} more`] : []), ...tests].join(" / "),
    scope: `Java ${versions.java} / BDS ${versions.bedrock}: compared with Java on BDS (BDS での照合): concrete inputs executed by the runtime and compared with Java's recorded state, except the scenarios' knownDiffs. Other values and contexts unverified`,
  };
}
