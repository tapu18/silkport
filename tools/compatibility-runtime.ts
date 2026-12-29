import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Scenario = {
  setup: string[];
  actions: ({ run: string } | Record<string, unknown>)[];
  bedrockRuntime?: string;
  bedrockPending?: string;
  datapack?: { functions?: Record<string, string[]> };
};

/** A Java-recorded scenario that a Node test executes through the runtime on a fake host and compares with Java, and, unless `fakeOnly`, a real-server test on BDS. */
export interface RuntimeScenario {
  id: string;
  /** Repository-relative test that runs the scenario. It must exist and name the scenario. */
  test: string;
  /** The command lines the test hands to the runtime, in the scenario's own text. */
  lines: (scenario: Scenario) => string[];
  /** The open issue that takes on the BDS comparison of a scenario BDS does not run yet. */
  fakeOnly?: number;
}

/** Runs every scenario on BDS and compares it with Java's record. */
export const bedrockScenarioTest = "packages/bridge/src/scenario/scenarios.servers.test.ts";
const bedrockMarker = "checkBedrockGolden(s)";
/** The open issue of the `command` family. It takes on shapes that only the setup of a scenario uses. */
const commandFamilyIssue = 179;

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

const actions = (scenario: Scenario) => scenario.actions.flatMap(action => typeof action.run === "string" ? [action.run] : []);
const functions = (scenario: Scenario) => Object.values(scenario.datapack?.functions ?? {}).flat();
// Setup, every datapack function and every command action.
const whole = (scenario: Scenario) => [...scenario.setup, ...functions(scenario), ...actions(scenario)];
const contextTest = "packages/bridge/src/runtime-context-ir.data.test.ts";
const scheduleTest = "packages/runtime-host/src/schedule.data.test.ts";
const macroTest = "packages/runtime-host/src/macro.data.test.ts";

export const runtimeScenarios: readonly RuntimeScenario[] = [
  { id: "score-operations", test: "packages/bridge/src/runtime-score-ir.data.test.ts",
    lines: scenario => [...scenario.setup, ...scenario.datapack!.functions!["m2:scores/operations"]!] },
  // The test loads no datapack, so m2:probe/noop is not exercised.
  { id: "storage-paths", test: "packages/bridge/src/runtime-storage-ir.data.test.ts", lines: scenario => [...scenario.setup, ...actions(scenario)] },
  { id: "storage-forms", test: "packages/bridge/src/runtime-storage-ir.data.test.ts", lines: whole },
  { id: "storage-number-strings", test: "packages/bridge/src/runtime-storage-ir.data.test.ts", lines: whole },
  { id: "snbt-unsigned", test: "packages/bridge/src/runtime-storage-ir.data.test.ts", lines: whole },
  { id: "snbt-number-syntax", test: "packages/bridge/src/runtime-storage-ir.data.test.ts", lines: scenario => whole(scenario).filter(line => !line.startsWith("$")) },
  ...["bossbar", "execute-context", "execute-anchor", "execute-dimension", "calls", "execute-order", "execute-order-reload", "execute-extra", "score-selector-conditions", "entity-nbt-read", "execute-conditions"]
    .map(id => ({ id, test: contextTest, lines: whole })),
  { id: "entity-nbt-write", test: contextTest, lines: scenario => {
    const ticks = scenario.actions.findIndex(action => "ticks" in action);
    return scenario.actions.slice(0, ticks).flatMap(action => typeof action.run === "string" && !/data merge entity .*\{(?:FallDistance|fall_distance):/.test(action.run) ? [action.run] : []);
  } },
  ...["schedule", "schedule-units", "schedule-day", "schedule-restart"].map(id => ({ id, test: scheduleTest, lines: whole })),
  // Macro templates ($ lines) are compiled, not parsed as a fixed shape. The test supplies
  // macro-arguments' marker and chest from fake world data instead of running these setup lines.
  ...["macro-arguments", "storage-macro"].map(id => ({ id, test: macroTest, lines: (scenario: Scenario) => whole(scenario)
    .filter(line => !line.startsWith("$") && !(id === "macro-arguments" && /^(summon marker|setblock|data merge block) /.test(line))) })),
];

export interface RuntimeScenarioLines {
  id: string;
  /** The scenario and the Node test. */
  source: string;
  lines: string[];
  /** The lines BDS runs too. The converter gets a world Java already set up, so setup lines are not among them. */
  bedrockLines: string[];
  /** Open issue that takes on the BDS comparison of the other lines. */
  bedrockIssue: number;
}

/** Read each scenario's runtime lines, failing if one of its tests was renamed or no longer covers the scenario. */
export function runtimeScenarioLines(root: string, scenarios: readonly RuntimeScenario[] = runtimeScenarios): RuntimeScenarioLines[] {
  return scenarios.map(({ id, test, lines, fakeOnly }) => {
    const testFile = join(root, test);
    if (!existsSync(testFile)) throw new Error(`Runtime scenario ${id}: test ${test} does not exist`);
    const text = readFileSync(testFile, "utf8");
    if (!text.includes(`"${id}"`) && !text.includes(`/${id}.json`)) throw new Error(`Runtime scenario ${id}: ${test} does not name the scenario`);
    const file = `scenarios/datapack/${id}.json`;
    if (!existsSync(join(root, file))) throw new Error(`Runtime scenario ${id}: ${file} does not exist`);
    const scenario = JSON.parse(readFileSync(join(root, file), "utf8")) as Scenario;
    const bedrock = runsOnBedrock(scenario);
    if (bedrock && fakeOnly !== undefined) throw new Error(`Runtime scenario ${id}: ${file} runs on BDS; remove fakeOnly`);
    if (!bedrock && fakeOnly === undefined) throw new Error(`Runtime scenario ${id}: ${file} no longer runs on BDS; restore it or name the open issue in fakeOnly`);
    if (bedrock) verifyBedrockScenarioTest(root);
    return { id, source: `${file}; ${test}`, lines: lines(scenario),
      bedrockLines: bedrock ? lines({ ...scenario, setup: [] }) : [], bedrockIssue: fakeOnly ?? commandFamilyIssue };
  });
}

/** What the scenarios prove for one command shape: compared on BDS, or only on the fake host. */
export interface ShapeEvidence {
  sources: Set<string>;
  bedrock: boolean;
  issues: Set<number>;
}

export function shapeEvidence(evidence: ShapeEvidence, versions: { java: string; bedrock: string }): { confidence: "measured"; source: string; scope: string } {
  const { sources, bedrock, issues } = evidence;
  const compared = "concrete scenario inputs executed by the runtime and compared with Java's recorded state";
  return {
    confidence: "measured",
    source: [...[...sources].sort(), ...(bedrock ? [bedrockScenarioTest] : [])].join(" / "),
    scope: bedrock
      ? `Java ${versions.java} / BDS ${versions.bedrock}: compared with Java on BDS and on a fake host (BDS での照合): ${compared}, except the scenarios' knownDiffs. Other values and contexts unverified`
      : `Java ${versions.java}: compared with Java on a fake host only (フェイクホストだけでの照合): ${compared}. BDS (${[...issues].sort((a, b) => a - b).map(n => `#${n}`).join(", ")}), other values and contexts unverified`,
  };
}
