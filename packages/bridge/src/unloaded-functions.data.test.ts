// 変換器が外す関数を、Java の記録（unloaded-functions.servers.test.ts）と突き合わせる（#2191、#2249）。
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fixedJavaVersion, javaGrammarSources } from "@je2be/converter";
import { paths } from "./paths.ts";
import { functionsOf, macros } from "./unloaded-functions/cases.ts";
import { convertCases, keptFunctions, reported } from "./unloaded-functions/convert.ts";
import { earlierVersions } from "./unloaded-functions/versions.ts";

// Earlier versions are not installed here. The fixed version's grammar and files stand for theirs; the servers test uses their own.
vi.mock("../../converter/src/java-grammars.ts", async original => {
  const actual = await original<typeof import("../../converter/src/java-grammars.ts")>();
  return { ...actual, loadJavaGrammars: () => actual.javaGrammarSources().map(source => ({ ...source, textFormat: "snbt", source, serverDirectory: "", commandsPath: paths.commandsReport, commandsSha256: "" })) };
});
vi.mock("../../converter/src/vanilla-files.ts", async original => {
  const { vanillaFiles } = await original<typeof import("../../converter/src/vanilla-files.ts")>();
  return { vanillaFiles: () => vanillaFiles(fixedJavaVersion) };
});

const read = (name: string) => JSON.parse(readFileSync(new URL(`./unloaded-functions/${name}.json`, import.meta.url), "utf8")) as unknown;
const java = read("java") as { notRun: string[]; tagRuns: number }, earlier = read("java-earlier") as Record<string, string[]>;
const unloaded = (notRun: string[]) => notRun.filter(id => !macros[id]).sort();
/** Calls with fixed names that fail. The converter says so at once. */
const refusedCalls = (notRun: string[]) => notRun.filter(id => /^macro_(loot|predicate|loot_missing)_fixed$/.test(id)).sort();

/** Lines with ranges that Java cannot read: the line itself is wrong, whatever it names (#1656). */
const isRange = (id: string) => id.startsWith("range_");

describe("a world of Java 26.4.1", () => {
  const result = convertCases(undefined, paths.commandsReport), kept = keptFunctions(result);

  it("leaves out the functions that Java does not load, and only those", () => {
    const lost = unloaded(java.notRun), unreadable = lost.filter(isRange);
    expect(Object.keys(functionsOf()).filter(id => !kept.includes(id)).sort()).toEqual(lost);
    expect(reported(result, "command parse failed")).toEqual(unreadable);
    expect(reported(result, "function not loaded by Java")).toEqual(lost.filter(id => !unreadable.includes(id)));
  });

  it("reports macro lines that fail for every value because of an argument without holes (#1656)", () => {
    const invalid = result.report.diagnostics.filter(one => one.reason.startsWith("invalid argument")).map(one => /function\/(.*)\.mcfunction/.exec(one.path)![1]!);
    expect(invalid.sort()).toEqual(java.notRun.filter(id => /^macro_(range|text)_/.test(id)).sort());
    expect(invalid).toHaveLength(3);
  });

  it("does not load a tag with such a function, as Java", () => {
    expect(java.tagRuns).toBe(0);
    expect(result.report.diagnostics).toContainEqual(expect.objectContaining({ reason: "function tag not loaded", path: "data/t/tags/function/with_unloaded.json" }));
  });

  it("tells the runtime what the lines of macros may name", () => {
    const { recipes, functions } = result.macroReferences!;
    expect(recipes).toContain("t:known");
    expect(recipes).not.toContain("t:nowhere");
    // The name is written in the line, so the call fails for every value. The form of `macro_recipe_fixed` has its own warning.
    expect(reported(result, "function call refused by Java")).toEqual(refusedCalls(java.notRun));
    expect(Object.keys(functions!).sort()).toEqual(refusedCalls(java.notRun).map(id => `t:${id}`));
  });

  it("names the tags of effects that it cannot convert", () => {
    expect(result.report.diagnostics).toContainEqual(expect.objectContaining({ reason: "native rewrite unsupported", path: "data/t/function/effect_tag.mcfunction:2", error: expect.stringContaining("#t:pair") }));
  });

  it("takes nothing for missing while a pack of the game is not known", () => {
    const left = keptFunctions(convertCases(undefined, paths.commandsReport, ["trade_rebalance"]));
    expect(left).toEqual(expect.arrayContaining(["loot_missing", "recipe_missing", "advancement_missing", "predicate_missing"]));
    expect(left).not.toContain("apply_bonus");
  });
});

describe.each(earlierVersions)("a world of Java %s", version => {
  const source = javaGrammarSources().find(source => source.version === version)!;
  const result = convertCases(source, paths.commandsReport), kept = keptFunctions(result);
  // The fixed version's grammar reads tags of effects, and definitions in the line, which these versions cannot.
  const unread = (id: string) => /^effect_.*tag/.test(id) || version === "1.20.4" && /_inline/.test(id);

  it("leaves out the functions that Java does not load, and only those", () => {
    const lost = unloaded(earlier[version]!).filter(id => !unread(id));
    expect(Object.keys(functionsOf(version)).filter(id => !kept.includes(id) && !unread(id)).sort()).toEqual(lost);
    expect(reported(result, "function not loaded by Java").filter(id => !unread(id))).toEqual(lost.filter(id => !isRange(id)));
    expect(reported(result, "command parse failed").filter(isRange)).toEqual(lost.filter(isRange));
    expect(reported(result, "function call refused by Java")).toEqual(refusedCalls(earlier[version]!));
  });
});
