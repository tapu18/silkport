import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { toCommandIR, type ParsedNode } from "@je2be/core";
import { bedrockScenarioEvidence, bedrockScenarioTest, runtimeEvidence, shapeEvidence, withoutEffect } from "./compatibility-runtime.ts";
import type { Row } from "./compatibility-inventory.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const advancementTest = "packages/runtime-host/src/advancement.servers.test.ts";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A repository with one scenario, its Java record and the BDS scenario test. */
function checkout(scenario: object, scores: Record<string, Record<string, number>> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ledger-runtime-"));
  dirs.push(dir);
  const write = (file: string, text: string) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
  write("scenarios/datapack/demo.json", JSON.stringify({ description: "demo", setup: ["say setup"], actions: [{ run: "say hi" }, { ticks: 1 }], observe: { scores: ["r"] }, ...scenario }));
  write("scenarios/datapack/demo.java.json", JSON.stringify({ java: "26.3", state: { scores } }));
  write(bedrockScenarioTest, "checkBedrockGolden(s)");
  return { dir, write };
}
const onBedrock = { bedrockRuntime: "actions", datapack: { functions: {} } };

describe("runtime evidence for the compatibility ledger", () => {
  // Fails `npm run check` when a scenario in scenarios/datapack/ is neither compared on BDS nor left out with a reason (#586).
  it("reads every scenario of this checkout and the advancement test outside scenarios/", () => {
    const evidence = runtimeEvidence(root);
    const lines = (part: string) => evidence.find(item => item.source.includes(part))?.lines ?? [];
    expect(lines("scenarios/datapack/macro-shapes.json").length).toBeGreaterThan(0);
    expect(lines("scenarios/convert/interaction-data.json").length).toBeGreaterThan(0);
    expect(lines("runtime-host/advancement.ts")).toContain("advancement revoke AdvAlice only probe:side");
    expect(evidence.find(item => item.source.includes("runtime-host/advancement.ts"))?.test).toBe(advancementTest);
  });

  it("fails for a datapack scenario that is neither compared on BDS nor pending with a reason", () => {
    expect(() => bedrockScenarioEvidence(checkout({}).dir)).toThrow("needs bedrockRuntime, or bedrockPending");
    expect(bedrockScenarioEvidence(checkout({ bedrockPending: "later (#1)" }).dir)).toEqual([]);
  });

  it("takes functions and actions but no setup, comments or macro templates, and joins continued lines", () => {
    const { dir } = checkout({ ...onBedrock, datapack: { functions: { "a:b": ["# note", "", "say \\", "  joined", "$say $(x)"] } } });
    expect(bedrockScenarioEvidence(dir)).toEqual([{ source: "scenarios/datapack/demo.json", test: bedrockScenarioTest, lines: ["say joined", "say hi"] }]);
  });

  it("leaves out lines that failed in Java or whose own result is a known difference", () => {
    const store = (kind: string, holder: string) => `execute store ${kind} score ${holder} r run say hi`;
    const actions = [store("success", "#failed"), store("success", "#ok"), store("result", "#zero"), store("result", "#known")];
    const { dir } = checkout({ ...onBedrock, actions: actions.map(run => ({ run })), knownDiffs: { "scores.r.#known": "differs (#1)" } },
      { r: { "#failed": 0, "#ok": 1, "#zero": 0, "#known": 3 } });
    expect(bedrockScenarioEvidence(dir)[0]!.lines).toEqual(actions.slice(1, 3));
  });

  it("fails when the Java record or the BDS comparison is gone", () => {
    const { dir, write } = checkout(onBedrock);
    write(bedrockScenarioTest, "it.skip()");
    expect(() => bedrockScenarioEvidence(dir)).toThrow("no longer contains");
    rmSync(join(dir, bedrockScenarioTest));
    expect(() => bedrockScenarioEvidence(dir)).toThrow("does not exist");
    write(bedrockScenarioTest, "checkBedrockGolden(s)");
    rmSync(join(dir, "scenarios/datapack/demo.java.json"));
    expect(() => bedrockScenarioEvidence(dir)).toThrow("Java's record is missing");
  });

  it("does not count game rules the runtime accepts without an effect", () => {
    const rule = (name: string, value?: ParsedNode["value"]) => toCommandIR(`gamerule ${name}`, [
      { kind: "literal", name: "gamerule", start: 0, end: 8 }, { kind: "literal", name, start: 9, end: 9 + name.length },
      ...(value ? [{ kind: "argument" as const, name: "value", start: 9, end: 9 + name.length, value }] : []),
    ]);
    expect(withoutEffect(rule("spread_vines", { kind: "bool", value: false }))).toMatchObject({ issue: 360 });
    expect(withoutEffect(rule("max_block_modifications", { kind: "number", value: 5 }))).toBeUndefined();
    expect(withoutEffect(rule("keep_inventory", { kind: "bool", value: true }))).toBeUndefined();
    expect(withoutEffect(rule("keep_inventory"))).toBeUndefined();
  });

  it("names the tests and only the first scenarios behind a shape", () => {
    const from = (source: string, test = bedrockScenarioTest) => ({ source, test, lines: [] });
    const { source, scope } = shapeEvidence([from("d"), from("b"), from("a"), from("a"), from("c"), from("e", "other.test.ts")], { java: "26.3", bedrock: "1.26.71.1" });
    expect(source).toBe(`a / b / c / 2 more / other.test.ts / ${bedrockScenarioTest}`);
    expect(scope).toContain("Java 26.3 / BDS 1.26.71.1");
    expect(scope).toContain("BDS での照合");
  });

  it("records the advancement commands in the committed ledger (#412)", () => {
    const rows = readFileSync(join(root, "docs/compatibility.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line) as Row);
    for (const command of ["grant", "revoke"]) {
      const row = rows.find(({ family, id }) => family === "command" && id === `advancement ${command} targets<minecraft:entity> only advancement<minecraft:resource_key>`);
      expect(row).toMatchObject({ method: "runtime", evidence: { confidence: "measured", source: expect.stringContaining(advancementTest) } });
    }
  });
});
