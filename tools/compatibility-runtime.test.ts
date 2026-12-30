import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bedrockScenarioTest, runtimeScenarioLines, runtimeScenarios, shapeEvidence, type RuntimeScenario } from "./compatibility-runtime.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const scenario = (id: string, test: string, fakeOnly?: number): RuntimeScenario => ({
  id, test, lines: s => [...s.setup, ...s.actions.flatMap(action => typeof action.run === "string" ? [action.run] : [])], ...(fakeOnly !== undefined && { fakeOnly }),
});

describe("runtime scenario evidence for the compatibility ledger", () => {
  it("points every listed scenario at an existing scenario and test on this checkout", () => {
    const read = runtimeScenarioLines(root);
    expect(read.map(entry => entry.id)).toEqual(runtimeScenarios.map(entry => entry.id));
    for (const { source, lines } of read) {
      expect(source).toMatch(/^scenarios\/datapack\/[\w-]+\.json; packages\/[\w-]+\/src\/[\w.-]+\.test\.ts$/);
      expect(lines.length).toBeGreaterThan(0);
    }
  });

  it("fails when a test was renamed, no longer names the scenario, or the scenario is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-runtime-"));
    try {
      mkdirSync(join(dir, "scenarios/datapack"), { recursive: true });
      writeFileSync(join(dir, "scenarios/datapack/demo.json"), JSON.stringify({ setup: ["say hi"], actions: [] }));
      const demo = { source: "scenarios/datapack/demo.json; demo.data.test.ts", lines: ["say hi"], bedrockLines: [] };
      writeFileSync(join(dir, "demo.data.test.ts"), `it.each(["demo"])`);
      writeFileSync(join(dir, "other.data.test.ts"), `it.each(["other"])`);
      expect(runtimeScenarioLines(dir, [scenario("demo", "demo.data.test.ts", 7)])).toEqual([{ id: "demo", ...demo, bedrockIssue: 7 }]);
      expect(() => runtimeScenarioLines(dir, [scenario("demo", "demo.servers.test.ts")])).toThrow("does not exist");
      expect(() => runtimeScenarioLines(dir, [scenario("demo", "other.data.test.ts")])).toThrow("does not name the scenario");
      writeFileSync(join(dir, "other.data.test.ts"), `it.each(["gone"])`);
      expect(() => runtimeScenarioLines(dir, [scenario("gone", "other.data.test.ts")])).toThrow("gone.json does not exist");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("tells lines BDS runs from setup lines, and fails when the scenario or the test leaves BDS", () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-runtime-bds-"));
    const write = (file: string, text: string) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
    const define = (extra: object) => write("scenarios/datapack/demo.json", JSON.stringify({ setup: ["say setup"], actions: [{ run: "say hi" }, { ticks: 1 }], ...extra }));
    const read = (fakeOnly?: number) => runtimeScenarioLines(dir, [scenario("demo", "demo.data.test.ts", fakeOnly)]);
    try {
      write("demo.data.test.ts", `it.each(["demo"])`);
      define({ bedrockRuntime: "actions" });
      expect(() => read()).toThrow(`${bedrockScenarioTest} does not exist`);
      write(bedrockScenarioTest, "it.skip()");
      expect(() => read()).toThrow("no longer contains");
      write(bedrockScenarioTest, "checkBedrockGolden(s)");
      expect(read()).toMatchObject([{ lines: ["say setup", "say hi"], bedrockLines: ["say hi"], bedrockIssue: 179 }]);
      expect(() => read(7)).toThrow("remove fakeOnly");
      for (const extra of [{}, { bedrockRuntime: "actions", bedrockPending: "later" }]) {
        define(extra);
        expect(() => read()).toThrow("no longer runs on BDS");
        expect(read(7)).toMatchObject([{ bedrockLines: [], bedrockIssue: 7 }]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes whether BDS or only the fake host compared a shape", () => {
    const versions = { java: "26.3", bedrock: "1.26.71.1" };
    const onBedrock = shapeEvidence({ sources: new Set(["b", "a"]), bedrock: true, issues: new Set([179]) }, versions);
    expect(onBedrock.source).toBe(`a / b / ${bedrockScenarioTest}`);
    expect(onBedrock.scope).toContain("BDS での照合");
    expect(onBedrock.scope).not.toContain("#");
    const fake = shapeEvidence({ sources: new Set(["a"]), bedrock: false, issues: new Set([179, 7]) }, versions);
    expect(fake.source).toBe("a");
    expect(fake.scope).toContain("フェイクホストだけでの照合");
    expect(fake.scope).toContain("BDS (#7, #179)");
  });
});
