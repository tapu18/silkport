// 変換器が外す関数を、固定版の Java の記録（unloaded-functions.servers.test.ts）と突き合わせる（#2191）。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { collectDatapacks, fixedJavaDataVersion } from "@je2be/converter";
import { MappingLookup, nbt, writeNbt } from "@je2be/core";
import { paths } from "./paths.ts";
import { functions, macros, writeUnloadedPack } from "./unloaded-functions/cases.ts";

const java = JSON.parse(readFileSync(new URL("./unloaded-functions/java.json", import.meta.url), "utf8")) as { notRun: string[]; tagRuns: number };
/** Java also looks these up when it loads a function. The converter keeps the function, and reports the line (#2249). */
const keptAnyway = ["loot_inline", "loot_missing", "loot_vanilla_block", "loot_vanilla_entity", "item_modify", "item_modify_missing", "predicate_missing", "advancement_missing", "advancement_revoke_missing", "effect_tag_missing"];

const worlds: string[] = [];
function convert() {
  const world = mkdtempSync(join(tmpdir(), "je2be-unloaded-"));
  worlds.push(world);
  const data = nbt.compound({ DataVersion: nbt.int(fixedJavaDataVersion), DataPacks: nbt.compound({ Enabled: nbt.list("string", [nbt.string("vanilla"), nbt.string("file/probe")]), Disabled: nbt.list("string", []) }) });
  const pack = join(world, "datapacks/probe");
  mkdirSync(dirname(pack), { recursive: true });
  writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: data }) }, "java")));
  writeUnloadedPack(pack);
  return collectDatapacks(world, { mappings: new MappingLookup({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [], items: [] }), blocksJson: paths.blocksReport, overrides: { commandsJson: paths.commandsReport } });
}
afterAll(() => { for (const world of worlds) rmSync(world, { recursive: true, force: true }); });

describe("a world of Java 26.4.1", () => {
  const result = convert(), kept = Object.keys(result.packs[0]!.functions).map(id => id.slice("t:".length));
  const reasons = (reason: string) => result.report.diagnostics.filter(one => one.reason === reason).map(one => /function\/(.*)\.mcfunction/.exec(one.path)![1]!);

  it("leaves out the functions that Java does not load, and only those", () => {
    const unloaded = java.notRun.filter(id => !macros[id]);
    expect(Object.keys(functions).filter(id => !kept.includes(id)).sort()).toEqual(unloaded.filter(id => !keptAnyway.includes(id)).sort());
    expect(keptAnyway.filter(id => !unloaded.includes(id))).toEqual([]);
    const unreadable = reasons("command parse failed");
    expect(unreadable.sort()).toEqual(unloaded.filter(id => id.startsWith("range_")).sort());
    expect([...new Set(reasons("function not loaded by Java"))].sort()).toEqual(unloaded.filter(id => !keptAnyway.includes(id) && !unreadable.includes(id)).sort());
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
    const { recipes, lootTables } = result.macroReferences!;
    expect(recipes).toContain("t:known");
    expect(recipes).not.toContain("t:nowhere");
    expect(lootTables).toContain("t:apply_bonus");
    expect(lootTables).not.toContain("t:plain");
    // The name is written in the line, so the call fails for every value. The form of `macro_recipe_fixed` has its own warning.
    expect(reasons("function call refused by Java")).toEqual(["macro_loot_fixed"]);
  });

  it("names the tags of effects that it cannot convert", () => {
    expect(result.report.diagnostics).toContainEqual(expect.objectContaining({ reason: "native rewrite unsupported", path: "data/t/function/effect_tag.mcfunction:2", error: expect.stringContaining("#t:pair") }));
  });
});
