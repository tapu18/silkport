// Adoption of rewrites that span functions, chains and removed definitions (#1068). The warnings come from the real analysis.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { deflateSync, gzipSync } from "node:zlib";
import AdmZip from "adm-zip";
import { nbt, writeNbt, type CommandTreeNode } from "@je2be/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferredBedrock } from "./command-chains.ts";
import { collectWarnings, renderMarkdownReport } from "./convert-report.ts";
import { compileBedrockRewrite } from "./bedrock-rewrites.ts";
import { analyzeWorldConversion, type ConvertOptions } from "./convert.ts";
import { fixedJavaDataVersion, fixedJavaVersion } from "./java-grammars.ts";
import { readTier3Item, readTier3Original, readTier3Rewrite, writeTier3Item } from "./tier3-bodies.ts";
import { stageTier3Rewrites } from "./tier3-rewrites.ts";

const installed = vi.hoisted(() => ({ grammars: [] as unknown[] }));
vi.mock("./java-grammars.ts", async (original) => ({ ...await original<typeof import("./java-grammars.ts")>(), loadJavaGrammars: () => installed.grammars }));
vi.mock("./vanilla-recipes.ts", () => ({ loadVanillaRecipes: () => ({ recipes: new Map(), itemTags: new Map(), files: ["advancement/story/root.json"] }) }));
vi.mock("./entity-type-tags.ts", async (original) => ({ ...await original<typeof import("./entity-type-tags.ts")>(), collectEntityTypeTags: () => undefined }));

const word = (next: Partial<CommandTreeNode>): CommandTreeNode => ({ type: "argument", parser: "minecraft:objective", ...next });
const literal = (children: Record<string, CommandTreeNode>): CommandTreeNode => ({ type: "literal", children });
const tree: CommandTreeNode = { type: "root", children: {
  function: literal({ name: { type: "argument", parser: "minecraft:function", executable: true } }),
  kill: literal({ targets: { type: "argument", parser: "minecraft:entity", properties: { type: "entities", amount: "multiple" }, executable: true } }),
  summon: literal({ entity: { type: "argument", parser: "minecraft:resource", properties: { registry: "minecraft:entity_type" }, children: {
    pos: { type: "argument", parser: "minecraft:vec3", children: { nbt: { type: "argument", parser: "minecraft:nbt_compound_tag", executable: true } } },
  } } }),
  team: literal({ list: literal({ team: { type: "argument", parser: "minecraft:team", executable: true } }) }),
  scoreboard: literal({ players: literal({ set: literal({ targets: { type: "argument", parser: "minecraft:score_holder", children: {
    objective: word({ children: { score: { type: "argument", parser: "brigadier:integer", executable: true } } }),
  } } }) }) }),
} };

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const jsonHash = (value: unknown) => hash(JSON.stringify(value));
const set = (name: string) => `scoreboard players set ${name} t 1`;
const unsupported = "team list fixture";
const overworld = "minecraft:overworld";
const recipe = JSON.stringify({ type: "minecraft:crafting_shapeless", ingredients: ["minecraft:stick"],
  result: { id: "minecraft:stick", components: { "minecraft:custom_data": { fixture: 1 }, "!minecraft:rarity": {} } } });
const recipePath = "data/demo/recipe/key.json";
const functionPath = (name: string) => `data/demo/function/${name}.mcfunction`;

let dir: string, world: string, rewrites: string, options: ConvertOptions;
const write = (file: string, body: string | Buffer) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
type Packs = Record<string, Record<string, string>>;

/** Enabled packs in order (a name ending in .zip is zipped), and one chain of two blocks from (0, 0, 0) to the south. */
function makeWorld(packs: Packs, commands: [string, string] = [set("a"), set("b")]): void {
  rmSync(world, { recursive: true, force: true });
  const strings = (values: string[]) => nbt.list("string", values.map(nbt.string));
  write(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: nbt.compound({
    DataVersion: nbt.int(fixedJavaDataVersion),
    DataPacks: nbt.compound({ Enabled: strings(Object.keys(packs).map(name => `file/${name}`)), Disabled: strings([]) }),
  }) }) }, "java")));
  for (const [name, files] of Object.entries(packs)) {
    const all = { "pack.mcmeta": JSON.stringify({ pack: { pack_format: 101 } }), ...files };
    if (name.endsWith(".zip")) {
      const zip = new AdmZip();
      for (const [path, body] of Object.entries(all)) zip.addFile(path, Buffer.from(body));
      mkdirSync(join(world, "datapacks"), { recursive: true });
      zip.writeZip(join(world, "datapacks", name));
    } else for (const [path, body] of Object.entries(all)) write(join(world, "datapacks", name, path), body);
  }
  const states = new BigInt64Array(256);
  states[0] = 1n; // z 0
  states[1] = 2n; // z 1
  const block = (name: string) => nbt.compound({ Name: nbt.string(name), Properties: nbt.compound({ facing: nbt.string("south"), conditional: nbt.string("false") }) });
  const body = deflateSync(writeNbt({ name: "", tag: nbt.compound({
    sections: nbt.list("compound", [nbt.compound({ Y: nbt.byte(0), block_states: nbt.compound({
      palette: nbt.list("compound", [nbt.compound({ Name: nbt.string("minecraft:air") }), block("minecraft:command_block"), block("minecraft:chain_command_block")]),
      data: { type: "longArray", value: states },
    }) })]),
    block_entities: nbt.list("compound", commands.map((command, z) => nbt.compound({ id: nbt.string("minecraft:command_block"),
      x: nbt.int(0), y: nbt.int(0), z: nbt.int(z), Command: nbt.string(command), auto: nbt.byte(z) }))),
  }) }, "java"));
  const region = Buffer.alloc(3 * 4096);
  region.writeUInt32BE((2 << 8) | 1, 0);
  region.writeUInt32BE(body.length + 1, 8192);
  region[8196] = 2;
  region.set(body, 8197);
  write(join(world, "region", "r.0.0.mca"), region);
}

type Part = { target: Record<string, unknown>; body: Record<string, unknown>; digest: string };
function functions(pack: string, bodies: Record<string, [original: string | null, replacement: string]>): Part {
  const ids = Object.keys(bodies).map(name => `demo:${name}`);
  const files = Object.entries(bodies).map(([name, [original, replacement]]) => {
    const path = `packs/${pack}/${functionPath(name)}`;
    write(join(rewrites, path), replacement);
    return { path, originalSha256: original === null ? null : hash(original), sha256: hash(replacement) };
  });
  return { target: { kind: "function", pack, functions: ids }, body: { files },
    digest: jsonHash(["function", pack, ids, files.map(f => [f.path, f.originalSha256, f.sha256])]) };
}
function chain(original: [string, string], commands: [string, string]): Part {
  const head = [0, 0, 0];
  const originalSha256 = jsonHash(original.map((command, z) => [overworld, [0, 0, z], z ? "chain" : "impulse", "south", false, z === 1, command]));
  const sha256 = jsonHash(commands);
  return { target: { kind: "chain", dimension: overworld, head }, body: { commands, originalSha256, sha256 },
    digest: jsonHash(["chain", overworld, head, originalSha256, sha256]) };
}
function removal(pack: string, definitions: Record<string, string>): Part {
  const files = Object.entries(definitions).map(([path, body]) => ({ path: `packs/${pack}/${path}`, originalSha256: hash(body), sha256: null }));
  return { target: { kind: "definition", pack, paths: Object.keys(definitions) }, body: { files },
    digest: jsonHash(["definition", pack, files.map(f => [f.path, f.originalSha256, null])]) };
}
const actions = (source = world) => collectWarnings(analyzeWorldConversion(source, options)).filter(w => w.severity === "action");
const item = (target: unknown, body: object, digest: string, warnings = actions().map(({ code, where }) => ({ code, where }))) => ({
  id: "item", status: "adopted", differences: [], target, warnings, ...body,
  verification: { scenario: "fixture", failedBefore: true, java: "passed", bedrock: "passed", runs: 3, converter: "fixture", sha256: digest },
});
const single = ({ target, body, digest }: Part) => item(target, body, digest);
const composite = (...parts: Part[]) => item({ kind: "composite", targets: parts.map(part => part.target) }, { parts: parts.map(part => part.body) },
  jsonHash(["composite", parts.map(part => part.digest)]));
const script = `import type { Rewrite } from "silkport";
import { world } from "@minecraft/server";
export default { functions: { "demo:main"(call) { call.scores.set("a", "t", world.getPlayers().length); return 1; } } } satisfies Rewrite;
`;
/** A Bedrock implementation of `replaced` (original bodies) and `added` functions. */
function bedrock(pack: string | undefined, replaced: Record<string, string>, source = script, added: string[] = []): Part {
  const path = "bedrock/main.ts", ids = [...Object.keys(replaced).map(name => `demo:${name}`), ...added];
  write(join(rewrites, path), source);
  const files = Object.entries(replaced).map(([name, body]) => ({ path: `packs/${pack}/${functionPath(name)}`, originalSha256: hash(body), sha256: null }));
  return { target: { kind: "bedrock", ...(pack && { pack }), functions: ids, script: path }, body: { files, script: { path, sha256: hash(source) } },
    digest: jsonHash(["bedrock", pack ?? null, ids, files.map(f => [f.path, f.originalSha256]), path, hash(source)]) };
}
const inBedrock = <T extends { verification: object }>(entry: T) => ({ ...entry, verification: { ...entry.verification, java: "reference" } });
function stage(...items: unknown[]) {
  write(join(rewrites, "rewrites.json"), JSON.stringify({ schemaVersion: 1, rewrites: items }));
  const work = mkdtempSync(join(dir, "work-"));
  return stageTier3Rewrites(world, work, rewrites, options);
}
function expectRejected(entry: unknown, reason: string): void {
  const { source, rewrites: [result] } = stage(entry);
  expect(result).toMatchObject({ status: "unsupported", reason: expect.stringContaining(reason) });
  expect(source).toBe(world);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "je2be-tier3-"));
  // convert.test.ts compares the conversion directories in the shared temporary directory while this file runs.
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, dir);
  world = join(dir, "world");
  rewrites = join(dir, "rewrites");
  const commandsJson = join(dir, "commands.json"), blocksJson = join(dir, "blocks.json"), mappingsJson = join(dir, "mappings.json");
  write(commandsJson, JSON.stringify(tree));
  write(blocksJson, "{}");
  write(mappingsJson, JSON.stringify({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [],
    items: [{ javaId: "minecraft:stick", bedrockId: "minecraft:stick" }] }));
  for (const name of ["LICENSE.geyser.txt", "NOTICE.txt"]) write(join(dir, name), "");
  installed.grammars = [{ version: fixedJavaVersion, dataVersion: fixedJavaDataVersion, packFormat: 101, packMinor: 0, textFormat: "snbt", commandsPath: commandsJson,
    java: "", serverDirectory: "", commandsSha256: hash(readFileSync(commandsJson)), source: { version: fixedJavaVersion, url: "https://example.invalid/", sha1: "0".repeat(40), functionDirectory: "function" } }];
  options = { java: "", chunkerJar: "", rewrite: { commandsJson, blocksJson, mappingsJson } };
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

it("still adopts a single function and a single chain with their own hashes", () => {
  const chainCommands: [string, string] = [unsupported, set("b")];
  makeWorld({ pack: { [functionPath("main")]: unsupported } }, chainCommands);
  const all = actions();
  const refs = (match: (where: string) => boolean) => all.filter(w => match(w.where)).map(({ code, where }) => ({ code, where }));
  const first = { ...single(functions("pack", { main: [unsupported, set("a")] })), id: "function", warnings: refs(where => where.startsWith("pack ")) };
  const second = { ...single(chain(chainCommands, [set("a"), set("b")])), id: "chain", warnings: refs(where => where.startsWith(overworld)) };
  const { source, rewrites: results } = stage(first, second);
  expect(results.map(({ status, reason }) => [status, reason])).toEqual([["adopted", expect.any(String)], ["adopted", expect.any(String)]]);
  expect(actions(source)).toEqual([]);
});

it.each(["pack", "pack.zip"])("adopts a function that replaces a removed recipe in %s", name => {
  makeWorld({ [name]: { [recipePath]: recipe, [functionPath("main")]: set("a") } });
  expect(actions().map(({ code, where }) => [code, where])).toEqual([["DP_RECIPE_UNSUPPORTED", `${name} ${recipePath}`]]);
  const exchange = functions(name, { main: [set("a"), set("b")], exchange: [null, set("c")] });
  const { source, rewrites: [result] } = stage(composite(removal(name, { [recipePath]: recipe }), exchange));
  expect(result).toMatchObject({ status: "adopted", target: { kind: "composite" } });
  expect(actions(source)).toEqual([]);
  expect(analyzeWorldConversion(source, options).datapacks.functions).toBe(2);
  // The input keeps the recipe.
  expect(actions()).toHaveLength(1);
  if (name === "pack") expect([world, source].map(path => existsSync(join(path, "datapacks", name, recipePath)))).toEqual([true, false]);
});

it("adopts a chain together with a reader and a helper that had no warning", () => {
  const original: [string, string] = [unsupported, set("b")];
  makeWorld({ pack: { [functionPath("reader")]: set("a") } }, original);
  const parts = [chain(original, [set("c"), set("b")]), functions("pack", { reader: [set("a"), set("c")], helper: [null, set("d")] })];
  const { source, rewrites: [result] } = stage(composite(...parts));
  expect(result).toMatchObject({ status: "adopted" });
  expect(actions(source)).toEqual([]);
  expect(readFileSync(join(source, "datapacks/pack", functionPath("reader")), "utf8")).toBe(set("c"));
  // Split into two items, the part without a warning cannot be adopted.
  expectRejected(single(parts[1]!), "対象の要対応・注意の警告が元の変換にありません");
});

it("rejects a composite whole when a hash, the warnings or the targets do not match", () => {
  const original: [string, string] = [unsupported, set("b")];
  const other = "data/demo/recipe/other.json";
  makeWorld({ pack: { [recipePath]: recipe, [other]: recipe, [functionPath("main")]: set("a") } }, original);
  const fixedChain = chain(original, [set("a"), set("b")]);
  const both = { [recipePath]: recipe, [other]: recipe };
  const good = () => functions("pack", { main: [set("a"), set("c")] });

  expectRejected(composite(fixedChain, good(), removal("pack", { [recipePath]: recipe + " " })), "元のハッシュが一致しません");
  expectRejected(composite(chain([set("x"), set("b")], [set("a"), set("b")]), good()), "元のチェーンのハッシュ");
  // The proof covers every part.
  const unproven = composite(fixedChain, good(), removal("pack", both));
  unproven.verification.sha256 = composite(fixedChain, good()).verification.sha256;
  expectRejected(unproven, "検証の記録と書き直しのハッシュが一致しません");
  // A definition must be the site of a warning the item resolves.
  const unlisted = composite(fixedChain, good(), removal("pack", both));
  unlisted.warnings = unlisted.warnings.filter(({ where }) => !where.includes("other"));
  expectRejected(unlisted, "無効化する定義ごとに");
  // The warning of `other` is outside this item.
  expectRejected(composite(good(), removal("pack", { [recipePath]: recipe })), "対象の要対応・注意の警告が元の変換にありません");
  // Warnings left in a target, and new ones in a helper.
  expectRejected(composite(chain(original, [unsupported, set("a")]), removal("pack", both)), "新しい、または対象に残った要対応");
  expectRejected(composite(fixedChain, removal("pack", both), functions("pack", { helper: [null, unsupported] })), "新しい、または対象に残った要対応");
  expectRejected(composite(fixedChain, fixedChain, removal("pack", both)), "対象が重なります");
  expectRejected(composite(fixedChain, good(), good()), "対象が重なります");
  // Removing definitions without a replacement only hides the warning.
  expectRejected(composite(removal("pack", both)), "ID、対象");
  expectRejected(single(removal("pack", both)), "ID、対象");

  const { rewrites: results } = stage({ ...composite(fixedChain, good(), removal("pack", both)), id: "all" }, { ...composite(fixedChain, good()), id: "again" });
  expect(results).toMatchObject([{ status: "adopted" }, { status: "unsupported", reason: expect.any(String) }]);
});

it("adopts a rewrite of a caution other lines use only when the caution is gone (#2107)", () => {
  const summon = (keys: string, tag = "guard") => `summon minecraft:bee 0 0 0 {Tags:["${tag}"],${keys}}`;
  const user = { [functionPath("user")]: "kill @e[tag=guard]" };
  const main = summon("PortalCooldown:5,Silent:1b");
  const cautions = (source = world) => collectWarnings(analyzeWorldConversion(source, options)).filter(w => w.severity === "caution");
  const entry = (original: string, replacement: string, helper?: string) => ({
    ...single(functions("pack", { main: [original, replacement], ...(helper !== undefined && { helper: [null, helper] as [null, string] }) })),
    warnings: [{ code: "DP_SUMMON_NBT", where: `pack ${functionPath("main")}:1` }],
  });

  makeWorld({ pack: { [functionPath("main")]: main, ...user } });
  expect(actions()).toEqual([]);
  expect(cautions().map(({ code, effect, references }) => [code, effect, references?.count])).toEqual([["DP_SUMMON_NBT", "cosmetic", 1], ["DP_SUMMON_NBT", undefined, 1]]);
  // The key that only changes the sound may stay.
  const { source, rewrites: [result] } = stage(entry(main, summon("Silent:1b")));
  expect(result).toMatchObject({ status: "adopted" });
  expect(cautions(source).map(({ effect }) => effect)).toEqual(["cosmetic"]);

  const left = "書き直した後も対象の注意が残っています: DP_SUMMON_NBT";
  expectRejected(entry(main, `${main}\n${set("a")}`), left);
  // Another text, line or function of the same item does not hide it.
  expectRejected(entry(main, `${set("a")}\n${summon("PortalCooldown:5", "other")}`), left);
  expectRejected(entry(main, "function demo:helper", main), left);
  // New actions are still refused, and a warning the conversion does not have cannot be listed.
  expectRejected(entry(main, `${set("a")}\n${unsupported}`), "新しい、または対象に残った要対応");
  expectRejected({ ...entry(main, set("a")), warnings: [{ code: "DP_SUMMON_NBT", where: `pack ${functionPath("user")}:1` }] }, "対象の要対応・注意の警告が元の変換にありません");

  // A caution that is not listed may stay.
  const two = `${main}\n${summon("PortalCooldown:5", "other")}`;
  makeWorld({ pack: { [functionPath("main")]: two, ...user } });
  expect(stage(entry(two, `${set("a")}\n${summon("PortalCooldown:5", "other")}`)).rewrites).toMatchObject([{ status: "adopted" }]);
  expectRejected(entry(two, `${two}\n${set("a")}`), left);
});

const hasJq = (() => { try { execFileSync("jq", ["--version"]); return true; } catch { return false; } })();
/** The commands are taken from the skill, so the text an agent runs is what is tested. CI must have jq. */
it.skipIf(!hasJq && !process.env.CI)("lists the warnings to rewrite in the order the skill describes (#2107)", () => {
  const skill = readFileSync(new URL("../../../.claude/skills/tier3-rewrite/SKILL.md", import.meta.url), "utf8");
  const commands = [...skill.matchAll(/^jq -r '([^']*\.severity == [^']*)' "\$WORK\/(\w+)\.mcworld\.report\.json"$/gm)];
  expect(commands.map(([, , report]) => report)).toEqual(["before", "after"]);
  const used = (count: number) => ({ references: { count, sites: ["pack a:1"] } });
  const warning = (code: string, severity: string, extra: object = {}) => ({ code, severity, area: "datapack", where: `at ${code}`, what: "what", message: "", remedy: "", detail: "detail", ...extra });
  const report = join(dir, "report.json");
  write(report, JSON.stringify({ warnings: [
    warning("CAUTION_FEW", "caution", used(2)), warning("CAUTION_UNUSED", "caution"), warning("ACTION_UNUSED", "action"),
    warning("ACTION_PARTICLE", "action", { effect: "invisible", ...used(9) }), warning("CAUTION_LOOKS", "caution", { effect: "cosmetic", ...used(9) }),
    warning("CAUTION_MANY", "caution", used(10)), warning("INFO", "info"), warning("ACTION_USED", "action", used(1)),
  ] }));
  for (const [, filter] of commands) {
    const rows = execFileSync("jq", ["-r", filter!, report], { encoding: "utf8" }).trimEnd().split("\n").map(row => row.split("\t").slice(0, 4));
    expect(rows).toEqual([
      ["action", "1", "ACTION_USED", "at ACTION_USED"], ["action", "0", "ACTION_UNUSED", "at ACTION_UNUSED"],
      ["caution", "10", "CAUTION_MANY", "at CAUTION_MANY"], ["caution", "2", "CAUTION_FEW", "at CAUTION_FEW"],
    ]);
  }
});

it("reports the reason of an unsupported item written as in the skill, and only with differences (#1076)", () => {
  makeWorld({ gate: { [functionPath("main")]: unsupported } });
  const skill = readFileSync(new URL("../../../.claude/skills/tier3-rewrite/SKILL.md", import.meta.url), "utf8");
  const section = skill.slice(skill.indexOf("**書き直せなかったとき**"));
  const example = JSON.parse(section.slice(section.indexOf("```json") + 7, section.indexOf("```", section.indexOf("```json") + 7))) as { rewrites: [Record<string, unknown>] };
  const [entry] = example.rewrites;
  expect(entry).toMatchObject({ status: "unsupported", files: [], differences: [] });
  expect(entry).not.toHaveProperty("verification");
  expect(entry.warnings).toEqual([{ code: expect.any(String), where: expect.any(String) }]);

  const { source, rewrites: results } = stage(entry);
  expect(source).toBe(world);
  expect(results).toEqual([{ id: entry.id, target: entry.target, status: "unsupported", reason: entry.reason, differences: [], verification: null }]);
  const report = { ...analyzeWorldConversion(world, options), rewrites: results };
  const warnings = collectWarnings(report);
  expect(warnings).toContainEqual(expect.objectContaining({ code: "TIER3_REWRITE_REJECTED", severity: "action", where: entry.id, detail: entry.reason }));
  const markdown = renderMarkdownReport(report, warnings, { converterVersion: "test", chunkerVersion: "test", mappingJavaVersion: "test" });
  expect(markdown).toContain(`| ${entry.id} | gate の t3:join | 不採用 | ${entry.reason} | なし | — |`);

  // Without the array, the item's own reason is replaced by the record error.
  const { differences: _, ...withoutDifferences } = entry;
  const [missing] = stage(withoutDifferences).rewrites;
  expect(missing).toMatchObject({ status: "unsupported", reason: "ID、対象、または Java との差の記録が不正です" });
});

it("rejects the removal of a definition another layer, pack or the game also has", () => {
  const main = { [functionPath("main")]: set("a") };
  const entry = (path = recipePath) => composite(functions("pack", { main: [set("a"), set("b")] }), removal("pack", { [path]: recipe }));
  makeWorld({ pack: { ...main, [recipePath]: recipe, [`old/${recipePath}`]: recipe } });
  expectRejected(entry(), "オーバーレイに同じ定義");
  makeWorld({ below: { [recipePath]: recipe }, pack: { ...main, [recipePath]: recipe } });
  expectRejected(entry(), "別の有効なデータパックに同じ定義");
  makeWorld({ pack: { ...main, [recipePath]: recipe }, above: { [recipePath]: recipe } });
  expectRejected(entry(), "別の有効なデータパックに同じ定義");
  const vanilla = "data/minecraft/recipe/stick.json";
  makeWorld({ pack: { ...main, [vanilla]: recipe } });
  expectRejected(entry(vanilla), "minecraft 名前空間");
  const legacy = "data/demo/recipes/key.json";
  makeWorld({ pack: { ...main, [legacy]: recipe } });
  expectRejected(entry(legacy), "この Java 版が読まない");
  makeWorld({ pack: main });
  expectRejected(entry("data/demo/tags/item/key.json"), "ID、対象");
});

it("adopts a Bedrock implementation of a function and leaves the source unchanged (#1152)", () => {
  makeWorld({ pack: { [functionPath("main")]: unsupported } });
  const { source, rewrites: [result], bedrock: compiled } = stage(inBedrock(single(bedrock("pack", { main: unsupported }))));
  expect(result).toMatchObject({ status: "adopted" });
  expect(compiled).toEqual([{ id: "item", functions: ["demo:main"], code: expect.stringContaining("export {") }]);
  expect(compiled[0]!.code).not.toContain("silkport");
  expect(readFileSync(join(source, "datapacks/pack", functionPath("main")), "utf8")).toBe("");
  expect(readFileSync(join(world, "datapacks/pack", functionPath("main")), "utf8")).toBe(unsupported);
});

/** Format 101 is the world's: `current` and `last` are selected in this order, `old` is not. */
const overlays = JSON.stringify({ pack: { pack_format: 101, min_format: 90, max_format: 101 }, overlays: { entries: [
  { directory: "current", min_format: 100, max_format: 101 }, { directory: "last", min_format: 101, max_format: 101 }, { directory: "old", min_format: 90, max_format: 99 },
] } });
const packFile = (root: string, pack: string, path: string) => {
  const file = join(root, "datapacks", pack);
  return pack.endsWith(".zip") ? new AdmZip(file).readAsText(path) : existsSync(join(file, path)) ? readFileSync(join(file, path), "utf8") : "";
};

it.each(["pack", "pack.zip"].flatMap(name => ["java", "bedrock"].map(side => [name, side] as const)))("rewrites only the overlay file the world uses in %s (%s, #1873)", (name, side) => {
  const main = functionPath("main");
  const replacement = side === "java" ? set("a") : "";
  const entry = (original: string) => side === "java" ? single(functions(name, { main: [original, replacement] })) : inBedrock(single(bedrock(name, { main: original })));
  const cases: [files: Record<string, string>, used: string][] = [
    [{ [`current/${main}`]: unsupported }, `current/${main}`],
    [{ [main]: set("x"), [`current/${main}`]: unsupported, [`old/${main}`]: set("y") }, `current/${main}`],
    [{ [`last/${main}`]: unsupported, [`current/${main}`]: set("x") }, `last/${main}`],
    [{ [main]: unsupported, [`old/${main}`]: set("y") }, main],
  ];
  for (const [files, used] of cases) {
    makeWorld({ [name]: { "pack.mcmeta": overlays, ...files } });
    expect(actions().map(({ where }) => where)).toEqual([expect.stringContaining(`${name} ${main}`)]);
    const { source, rewrites: [result] } = stage(entry(unsupported));
    expect(result).toMatchObject({ status: "adopted" });
    expect(actions(source)).toEqual([]);
    for (const path of [main, ...["current", "last", "old"].map(directory => `${directory}/${main}`)]) {
      expect(packFile(source, name, path), path).toBe(path === used ? replacement : files[path] ?? "");
    }
    // The hash must be of the file in use, not of another layer.
    for (const other of [set("x"), set("y")]) expectRejected(entry(other), "元のハッシュが一致しません");
  }
});

it("ignores functions in overlays the world does not use when adding or replacing one (#1873)", () => {
  const main = { [functionPath("main")]: unsupported };
  const withHelper = () => single(functions("pack", { main: [unsupported, set("a")], helper: [null, set("b")] }));
  const added = () => inBedrock(single(bedrock("pack", { main: unsupported }, script.replace('return 1; }', 'return 1; }, "demo:helper"() { return 1; }'), ["demo:helper"])));
  for (const [directory, adopted] of [["old", true], ["current", false]] as const) {
    makeWorld({ pack: { "pack.mcmeta": overlays, ...main, [`${directory}/${functionPath("helper")}`]: set("x") } });
    if (adopted) for (const entry of [withHelper(), added()]) expect(stage(entry).rewrites).toMatchObject([{ status: "adopted" }]);
    else {
      expectRejected(withHelper(), "元のハッシュが一致しません");
      expectRejected(added(), "files の項目が必要");
    }
    makeWorld({ pack: main, above: { "pack.mcmeta": overlays, [`${directory}/${functionPath("helper")}`]: set("x") } });
    if (adopted) expect(stage(withHelper()).rewrites).toMatchObject([{ status: "adopted" }]);
    else expectRejected(withHelper(), "別の有効なデータパックに同じ関数");
  }
});

it("adopts rewrites of a function with an empty path (#1637)", () => {
  makeWorld({ pack: { [functionPath("")]: unsupported } });
  const { source, rewrites: [result] } = stage(single(functions("pack", { "": [unsupported, set("a")] })));
  expect(result).toMatchObject({ status: "adopted", target: { functions: ["demo:"] } });
  expect(actions(source)).toEqual([]);
  const implementation = inBedrock(single(bedrock("pack", { "": unsupported }, script.replace("demo:main", "demo:"))));
  expect(stage(implementation).bedrock).toMatchObject([{ functions: ["demo:"] }]);
});

it("resolves the packs of a relative source as the validation context does (#1174)", () => {
  makeWorld({ pack: { [functionPath("main")]: unsupported } });
  const entries = [{ ...single(functions("pack", { main: [unsupported, set("a")] })), id: "function" }, { ...inBedrock(single(bedrock("pack", { main: unsupported }))), id: "bedrock" }];
  for (const entry of entries) {
    write(join(rewrites, "rewrites.json"), JSON.stringify({ schemaVersion: 1, rewrites: [entry] }));
    const { rewrites: [result] } = stageTier3Rewrites(relative(process.cwd(), world), mkdtempSync(join(dir, "work-")), rewrites, options);
    expect(result).toMatchObject({ id: entry.id, status: "adopted" });
  }
});

it("runs a chain that reaches an added Bedrock function after the tick's command blocks (#1152)", () => {
  const commands: [string, string] = [unsupported, set("b")];
  makeWorld({}, commands);
  const source = script.replace("demo:main", "demo:added");
  const { source: staged, rewrites: [result], bedrock: compiled } = stage(inBedrock(composite(chain(commands, ["function demo:added", set("b")]), bedrock(undefined, {}, source, ["demo:added"]))));
  expect(result).toMatchObject({ status: "adopted" });
  const report = analyzeWorldConversion(staged, { ...options, bedrockRewrites: compiled });
  expect(report.commands?.chains).toMatchObject([{ status: "runtime", deferred: true, reason: deferredBedrock }]);
  const warnings = collectWarnings({ ...report, rewrites: [result!] });
  expect(warnings.filter(w => w.severity === "action")).toEqual([]);
  expect(warnings.map(w => w.code)).toContain("TIER3_BEDROCK_IMPLEMENTATION");
});

it("reports calls of functions in no pack, but not of those an adopted Bedrock implementation adds (#1868)", () => {
  makeWorld({ pack: { [functionPath("main")]: unsupported } });
  const main = functions("pack", { main: [unsupported, "function demo:added\nfunction demo:nowhere"] });
  const added = bedrock(undefined, {}, script.replace("demo:main", "demo:added"), ["demo:added"]);
  const { source, rewrites: [result], bedrock: compiled } = stage(inBedrock(composite(main, added)));
  expect(result).toMatchObject({ status: "adopted" });
  const missing = (bedrockRewrites: typeof compiled) => analyzeWorldConversion(source, { ...options, bedrockRewrites }).datapacks.diagnostics
    .filter(({ reason }) => reason === "called function missing").map(({ error }) => error);
  expect(missing(compiled)).toEqual(["demo:nowhere"]);
  expect(missing([])).toEqual(["demo:added", "demo:nowhere"]);
});

it.each([
  ["a type error", script.replace("return 1", 'return "1"'), "型検査"],
  ["a missing implementation", script.replace("demo:main", "demo:other"), "型検査"],
  ["a beta API", script.replace("world.getPlayers().length", "world.beforeEvents.chatSend ? 1 : 0"), "型検査"],
  ["a Node module", `import "node:fs";\n${script}`, "import できるのは"],
  ["a dynamic import", script.replace("return 1", 'void import("@minecraft/server"); return 1'), "動的な import"],
])("rejects a Bedrock implementation with %s (#1152)", (_name, source, reason) => {
  makeWorld({ pack: { [functionPath("main")]: unsupported } });
  expectRejected(inBedrock(single(bedrock("pack", { main: unsupported }, source))), reason);
});

it("rejects Bedrock implementations whose record, hash or target does not match (#1152)", () => {
  makeWorld({ pack: { [functionPath("main")]: unsupported } });
  const part = bedrock("pack", { main: unsupported });
  expectRejected(single(part), "検証の記録");
  expectRejected(inBedrock(single({ ...part, digest: hash("other") })), "検証の記録と書き直し");
  const undeclared = bedrock("pack", {}, script, ["demo:main"]);
  expectRejected(inBedrock(single(undeclared)), "files の項目が必要");
  write(join(rewrites, "bedrock/main.ts"), script + "// changed\n");
  expectRejected(inBedrock(single(part)), "書き直しのハッシュ");
});

it("compiles the example the skill refers to (#1152)", () => {
  const example = readFileSync(new URL("../../../scenarios/tier3/bedrock-rewrite.ts", import.meta.url), "utf8");
  expect(compileBedrockRewrite(example, ["t3:inspect"])).toContain("@minecraft/server");
});

it("reads the bodies to verify and records hashes that adoption accepts until a body changes (#978)", () => {
  makeWorld({ low: { [functionPath("main")]: set("low") }, a: { [functionPath("main")]: `${unsupported}\r\nfunction demo:other\n`, [functionPath("other")]: set("o"), [recipePath]: recipe } }, ["function demo:main", set("b")]);
  const parts = [functions("a", { main: [null, "function demo:helper\n"], helper: [null, set("a")] }), removal("a", { [recipePath]: "" }), chain(["", ""], ["function demo:main", set("c")])];
  const entry = { ...composite(...parts), parts: [{}, {}, { commands: ["function demo:main", set("c")] }], verification: undefined };
  write(join(rewrites, "rewrites.json"), JSON.stringify({ schemaVersion: 1, rewrites: [{ id: "other" }, entry] }));
  const read = readTier3Item(rewrites, "item");
  expect(() => readTier3Item(rewrites, "missing")).toThrow("0 件");
  const original = readTier3Original(world, read, {}, options);
  expect(original).toMatchObject({ functions: { "demo:main": [unsupported, "function demo:other"] }, definitions: { [recipePath]: recipe }, omittedFunctions: ["demo:other"] });
  expect(original.functions).not.toHaveProperty("demo:helper");
  expect(original.chains.map(({ blocks }) => blocks.map(({ command }) => command))).toEqual([["function demo:main", set("b")]]);
  expect(readTier3Original(world, read, { functions: ["demo:other"] }, options)).toMatchObject({ functions: { "demo:other": [set("o")] }, omittedFunctions: [] });
  expect(() => readTier3Original(world, read, { functions: ["demo:none"] }, options)).toThrow("demo:none");

  const rewrite = readTier3Rewrite(world, rewrites, read, options);
  expect(rewrite).toMatchObject({ functions: { "demo:main": ["function demo:helper"], "demo:helper": [set("a")] }, removed: [recipePath], implementations: [] });
  const { sha256: _, ...passed } = entry.verification ?? composite(...parts).verification;
  const record = (verification: object) => {
    writeTier3Item(rewrites, "item", rewrite.generated, { ...verification, sha256: rewrite.sha256 });
    return readTier3Item(rewrites, "item");
  };
  expect(stage(record(passed)).rewrites[0]!.reason).toContain("検証記録とハッシュが一致し");
  write(join(rewrites, "rewrites.json"), JSON.stringify({ schemaVersion: 1, rewrites: [entry] }));
  expectRejected(record({ ...passed, bedrock: "failed", runs: 0 }), "採用条件");
  const verified = readTier3Item(rewrites, "item") as { parts: object[] };
  write(join(rewrites, "rewrites.json"), JSON.stringify({ schemaVersion: 1, rewrites: [entry] }));
  const adopted = record(passed) as { parts: object[] };
  expectRejected({ ...adopted, parts: [...verified.parts.slice(0, 2), { ...verified.parts[2], commands: ["function demo:main", set("d")] }] }, "ハッシュが一致しません");
  write(join(rewrites, `packs/a/${functionPath("helper")}`), set("z"));
  expectRejected(adopted, "書き直しのハッシュが一致しません");
});
