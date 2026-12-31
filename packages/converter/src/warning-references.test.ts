// 警告の対象を使うほかの行の数え方（#1800）。警告は実際の解析から作る。
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync, gzipSync } from "node:zlib";
import { CommandParser, nbt, parseSnbt, toCommandIR, writeNbt, type CommandTreeNode, type EntitySelector, type NbtCompound, type SelectorArgument } from "@je2be/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { collectWarnings, renderMarkdownReport, type ReportWarning } from "./convert-report.ts";
import { analyzeWorldConversion, type ConvertOptions, type ConvertReport } from "./convert.ts";
import { fixedJavaDataVersion, fixedJavaVersion } from "./java-grammars.ts";
import { DISPLAY_SETTINGS, markReferences, selectsByTag, type WorldLine } from "./warning-references.ts";

const installed = vi.hoisted(() => ({ grammars: [] as unknown[] }));
vi.mock("./java-grammars.ts", async (original) => ({ ...await original<typeof import("./java-grammars.ts")>(), loadJavaGrammars: () => installed.grammars }));
vi.mock("./vanilla-recipes.ts", () => ({ loadVanillaRecipes: () => ({ recipes: new Map(), itemTags: new Map() }) }));
vi.mock("./entity-type-tags.ts", async (original) => ({ ...await original<typeof import("./entity-type-tags.ts")>(), collectEntityTypeTags: () => undefined }));

const arg = (parser: string, extra: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "argument", parser, ...extra });
const lit = (children: Record<string, CommandTreeNode> = {}, extra: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "literal", children, ...extra });
const entities = { properties: { type: "entities", amount: "multiple" } };
const tail: Partial<CommandTreeNode> = { redirect: ["execute"] };
const tree: CommandTreeNode = { type: "root", children: {
  kill: lit({ targets: arg("minecraft:entity", { ...entities, executable: true }) }),
  summon: lit({ entity: arg("minecraft:resource", { properties: { registry: "minecraft:entity_type" }, children: { pos: arg("minecraft:vec3", { children: { nbt: arg("minecraft:nbt_compound_tag", { executable: true }) } }) } }) }),
  scoreboard: lit({
    objectives: lit({ add: lit({ objective: arg("minecraft:objective", { children: { criteria: arg("minecraft:objective_criteria", { executable: true }) } }) }) }),
    players: lit({
      set: lit({ targets: arg("minecraft:score_holder", { children: { objective: arg("minecraft:objective", { children: { score: arg("brigadier:integer", { executable: true }) } }) } }) }),
      get: lit({ target: arg("minecraft:score_holder", { children: { objective: arg("minecraft:objective", { executable: true }) } }) }),
    }),
  }),
  execute: lit({
    as: lit({ targets: arg("minecraft:entity", { ...entities, ...tail }) }),
    unless: lit({ entity: lit({ entities: arg("minecraft:entity", { ...entities, executable: true, ...tail }) }) }),
    run: { type: "literal" },
  }),
} };

let dir: string, world: string, options: ConvertOptions;
const write = (file: string, body: string | Buffer) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const snbt = (text: string) => parseSnbt(text) as NbtCompound;

/** チャンク (0, 0) だけの領域ファイル */
function region(chunk: NbtCompound): Buffer {
  const body = deflateSync(writeNbt({ name: "", tag: chunk }, "java"));
  const file = Buffer.alloc(8192 + 4096 * Math.ceil((body.length + 5) / 4096));
  file.writeUInt32BE((2 << 8) | (file.length / 4096 - 2), 0);
  file.writeUInt32BE(body.length + 1, 8192);
  file[8196] = 2;
  file.set(body, 8197);
  return file;
}
/** コマンドブロックは (0, 0, 0) から南へ、互いにつながらない向きで置く */
function analyze({ functions = {}, saved = [], blocks = [] }: { functions?: Record<string, string[]>; saved?: string[]; blocks?: string[] }): ConvertReport {
  const strings = (values: string[]) => nbt.list("string", values.map(nbt.string));
  write(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: nbt.compound({
    DataVersion: nbt.int(fixedJavaDataVersion), DataPacks: nbt.compound({ Enabled: strings(["file/pack"]), Disabled: strings([]) }),
  }) }) }, "java")));
  write(join(world, "datapacks/pack/pack.mcmeta"), JSON.stringify({ pack: { pack_format: 101 } }));
  for (const [name, lines] of Object.entries(functions)) write(join(world, `datapacks/pack/data/demo/function/${name}.mcfunction`), lines.join("\n"));
  write(join(world, "entities/r.0.0.mca"), region(nbt.compound({ Position: { type: "intArray", value: Int32Array.of(0, 0) }, Entities: nbt.list("compound", saved.map(snbt)) })));
  const states = new BigInt64Array(256);
  blocks.forEach((_, z) => { states[z] = 1n; });
  write(join(world, "region/r.0.0.mca"), region(nbt.compound({
    sections: nbt.list("compound", [nbt.compound({ Y: nbt.byte(0), block_states: nbt.compound({
      palette: nbt.list("compound", [snbt(`{Name:"minecraft:air"}`), snbt(`{Name:"minecraft:command_block",Properties:{facing:"up",conditional:"false"}}`)]),
      data: { type: "longArray", value: states },
    }) })]),
    block_entities: nbt.list("compound", blocks.map((command, z) => nbt.compound({ id: nbt.string("minecraft:command_block"), x: nbt.int(0), y: nbt.int(0), z: nbt.int(z), Command: nbt.string(command), auto: nbt.byte(0) }))),
  })));
  return analyzeWorldConversion(world, options);
}
const at = (name: string, line: number) => `pack data/demo/function/${name}.mcfunction:${line}`;
const only = (warnings: readonly ReportWarning[], code: string, what: string): ReportWarning => {
  const found = warnings.filter(w => w.code === code && w.what?.includes(what));
  expect(found, `${code} ${what}: ${JSON.stringify(warnings.map(w => [w.code, w.what]))}`).toHaveLength(1);
  return found[0]!;
};
const entity = (id: string, uuid: number, extra: string) => `{id:"minecraft:${id}",UUID:[I;0,0,0,${uuid}],Pos:[${uuid}.5d,64d,0.5d],Rotation:[0f,0f],${extra}}`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "je2be-references-"));
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, dir);
  world = join(dir, "world");
  const commandsJson = join(dir, "commands.json"), blocksJson = join(dir, "blocks.json"), mappingsJson = join(dir, "mappings.json");
  write(commandsJson, JSON.stringify(tree));
  write(blocksJson, "{}");
  write(mappingsJson, JSON.stringify({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [], items: [] }));
  for (const name of ["LICENSE.geyser.txt", "NOTICE.txt"]) write(join(dir, name), "");
  installed.grammars = [{ version: fixedJavaVersion, dataVersion: fixedJavaDataVersion, packFormat: 101, packMinor: 0, textFormat: "snbt", commandsPath: commandsJson,
    java: "", serverDirectory: "", commandsSha256: createHash("sha256").update(readFileSync(commandsJson)).digest("hex"),
    source: { version: fixedJavaVersion, url: "https://example.invalid/", sha1: "0".repeat(40), functionDirectory: "function" } }];
  options = { java: "", chunkerJar: "", rewrite: { commandsJson, blocksJson, mappingsJson } };
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

it("動かない個体とタグを失う額縁・絵画に、種類とタグで選ぶ行だけを付ける (#1295・#1299)", () => {
  const report = analyze({
    saved: [
      entity("enderman", 1, `NoAI:1b,Tags:["guard","east"]`), entity("enderman", 2, `NoAI:1b,Tags:["unused"]`), entity("enderman", 3, "NoAI:1b"),
      // 向きのない額縁と、BE にない絵画。どちらもタグを引き継げない。
      entity("item_frame", 4, `Facing:9b,Tags:["clue"]`), entity("painting", 5, `variant:"demo:none",facing:0b,Tags:["clue","art"]`),
    ],
    functions: {
      a: ["# comment", "kill @e[type=minecraft:enderman,tag=guard]", "", "kill @e[tag=guard,tag=!east]", "kill @e[type=minecraft:cow,tag=guard]", "kill @a[tag=guard]", "kill @e[type=minecraft:enderman]"],
      b: ["execute as @e[tag=east] run kill @e[type=minecraft:item_frame,tag=clue]", "$kill @e[type=minecraft:enderman,tag=$(tag)]", "$kill @e[tag=guard,name=$(name)]", "kill @e[tag=art]"],
    },
    blocks: ["kill @e[tag=east,limit=1]"],
  });
  const warnings = collectWarnings(report);
  expect(only(warnings, "ENTITY_STATE_UNSUPPORTED", "000000000001） の NoAI")).toMatchObject({
    severity: "caution", references: { count: 4, sites: [at("a", 2), at("b", 1), at("b", 3)] },
  });
  for (const uuid of ["000000000002", "000000000003"]) expect(only(warnings, "ENTITY_STATE_UNSUPPORTED", `${uuid}） の NoAI`)).not.toHaveProperty("references");
  const lost = warnings.filter(w => w.what?.endsWith(" の Tags"));
  expect(lost.map(w => [w.what!.split("（")[0], w.references])).toEqual([
    ["minecraft:item_frame", { count: 1, sites: [at("b", 1)] }], ["minecraft:painting", { count: 1, sites: [at("b", 4)] }]]);

  // 印のある警告を先に出し、ないことの意味を書く。重大度は変えない。
  const markdown = renderMarkdownReport(report, warnings, { converterVersion: "test", chunkerVersion: "test", mappingJavaVersion: "test" });
  expect(markdown).toContain(`ほか 4 行がこの対象を使う（例: ${at("a", 2)}、${at("b", 1)}、${at("b", 3)}）`);
  expect(markdown).toContain("影響がないという意味ではありません");
  expect(markdown).toContain("ほかのコマンドが対象を使うもの: 3 件");
  const plain = structuredClone(report);
  for (const issue of [...plain.entities.fields, ...plain.entities.skipped]) delete issue.references;
  const severities = (list: readonly ReportWarning[]) => list.map(w => w.severity);
  expect(severities(collectWarnings(plain))).toEqual(severities(warnings));
});

it("召喚の警告に、召喚する個体と乗る個体を選ぶほかの行を付ける", () => {
  const summon = `summon minecraft:pig ~ ~ ~ {Silent:1b,Tags:["boss"],Passengers:[{id:"minecraft:cow",Tags:["rider"]}]}`;
  const report = analyze({
    functions: {
      // 自分の行は数えない
      spawn: [`execute unless entity @e[tag=boss] run ${summon}`, `summon minecraft:pig ~ ~ ~ {Silent:1b,Tags:["alone"]}`, `summon minecraft:pig ~ ~ ~ {Silent:1b}`, `$summon minecraft:pig ~ ~ ~ {Silent:1b,Tags:["$(tag)"]}`],
      use: ["kill @e[type=minecraft:pig,tag=boss]", "kill @e[type=minecraft:pig,tag=rider]", "kill @e[type=minecraft:cow,tag=rider]", "kill @e[tag=x]"],
    },
    blocks: [summon],
  });
  const warnings = collectWarnings(report).filter(w => w.severity !== "info" && /summon NBT .*: Silent/.test(w.detail ?? ""));
  const of = (where: string) => warnings.filter(w => w.where === where).map(w => w.references);
  expect(of(at("spawn", 1))).toEqual([{ count: 2, sites: [at("use", 1), at("use", 3)] }]);
  expect(of(at("spawn", 2))).toEqual([undefined]);
  expect(of(at("spawn", 3))).toEqual([undefined]);
  expect(of(at("spawn", 4))).toEqual([undefined]);
  expect(of("minecraft:overworld (0, 0, 0)")).toEqual([{ count: 3, sites: [at("spawn", 1), at("use", 1), at("use", 3)] }]);
});

it("目的変数の警告に、そのスコアを読む行を付ける", () => {
  const report = analyze({
    functions: {
      load: ["scoreboard objectives add press trigger", "scoreboard objectives add quiet trigger", "scoreboard players set @a press 0"],
      tick: ["execute as @a[scores={press=1..}] run scoreboard players set @s press 0", "scoreboard players get #fake press"],
    },
  });
  const triggers = collectWarnings(report).filter(w => w.code === "SCORE_TRIGGER_INPUT");
  expect(triggers.map(w => [w.where, w.references])).toEqual([["スコア press", { count: 2, sites: [at("tick", 1), at("tick", 2)] }], ["スコア quiet", undefined]]);

  // 引き継げないスコアは、その保持者を読み得る行だけを数える
  const parser = new CommandParser(tree, { textFormat: "snbt" });
  const worldLines = ["scoreboard players get #fake press", "execute as @e[scores={press=1..}] run kill @s", "kill @s"].map((source, line): WorldLine => {
    const parsed = parser.parse(source);
    if (!parsed.ok) throw new Error(source);
    return { where: `line ${line}`, ir: toCommandIR(source, parsed.nodes) };
  });
  const skipped = ["0b6d4e7a-1f2c-4d3e-9a8b-7c6d5e4f3a2b", DISPLAY_SETTINGS].map(participant => ({ objective: "press", participant, reason: "x" }));
  const scored: ConvertReport = { ...report, scores: { objectives: 1, participants: 0, skipped } };
  markReferences(scored, { datapacks: { schemaVersion: 1, packs: [] }, functionSites: new Map(), worldLines, issueTags: new Map() });
  expect(scored.scores.skipped.map(entry => entry.references)).toEqual([{ count: 1, sites: ["line 1"] }, { count: 2, sites: ["line 0", "line 1"] }]);
});

it("セレクタの種類とタグの条件を、個体に当てる", () => {
  const text = (key: string, value: string, negated = false): SelectorArgument => ({ key, negated, value: { kind: "string", value } }) as SelectorArgument;
  const type = (id: string, tag = false, negated = false): SelectorArgument => ({ key: "type", negated, value: { kind: "resource", id, tag } }) as SelectorArgument;
  const nbtTags = (value: string): SelectorArgument => ({ key: "nbt", negated: false, value: { kind: "nbt", value: snbt(value) } }) as SelectorArgument;
  const pig = { type: "minecraft:pig", tags: ["a", "b"] };
  const members = new Map([["minecraft:land", new Set(["minecraft:pig"])], ["minecraft:sea", new Set(["minecraft:cod"])]]);
  const matches = (variable: string, ...conditions: SelectorArgument[]) => selectsByTag({ variable, arguments: conditions } as EntitySelector, pig, members);
  expect(matches("e", text("tag", "a"))).toBe(true);
  expect(matches("s", text("tag", "a"), text("tag", "c", true))).toBe(true);
  expect(matches("e", text("tag", "a"), text("tag", "b", true))).toBe(false);
  expect(matches("e", text("tag", "c", true))).toBe(false);
  expect(matches("e", text("tag", "a"), text("tag", ""))).toBe(false);
  expect(matches("e", text("tag", "", true))).toBe(false);
  expect(matches("p", text("tag", "a"))).toBe(false);
  expect(matches("r", text("tag", "a"))).toBe(false);
  expect(matches("r", type("minecraft:pig"), text("tag", "a"))).toBe(true);
  expect(matches("e", type("minecraft:pig", false, true), text("tag", "a"))).toBe(false);
  expect(["land", "sea", "unknown"].map(id => matches("e", type(`minecraft:${id}`, true), text("tag", "a")))).toEqual([true, false, true]);
  expect([`{Tags:["a"]}`, `{Tags:["a","c"]}`, "{Air:1s}"].map(value => matches("e", nbtTags(value)))).toEqual([true, false, false]);
});
