import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { CommandParser, MappingLookup, nbt, toCommandIR, writeNbt, type CommandBlockInfo, type CommandTreeNode } from "@je2be/core";
import { afterEach, describe, expect, it } from "vitest";
import { successReadBlocks, type Comparator } from "./chain-hazards.ts";
import { prepareWorldCommands } from "./command-rewrite.ts";
import { collectWarnings, renderMarkdownReport } from "./convert-report.ts";
import type { ConvertReport } from "./convert.ts";
import { effectOnly, macroEffectOnly } from "./effect-only.ts";
import { fixedJavaDataVersion } from "./java-grammars.ts";

const arg = (parser: string, rest: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "argument", parser, ...rest });
const lit = (rest: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "literal", ...rest });
const tail = { redirect: ["execute"] };
const players = arg("minecraft:entity", { properties: { type: "players", amount: "multiple" }, executable: true });
const tree: CommandTreeNode = { type: "root", children: {
  execute: lit({ children: {
    run: lit(),
    as: lit({ children: { targets: arg("minecraft:entity", { properties: { type: "entities", amount: "multiple" }, ...tail }) } }),
    summon: lit({ children: { entity: arg("minecraft:resource", { properties: { registry: "minecraft:entity_type" }, ...tail }) } }),
    if: lit({ children: {
      function: lit({ children: { name: arg("minecraft:function", tail) } }),
      entity: lit({ children: { entities: arg("minecraft:entity", { properties: { type: "entities", amount: "multiple" }, executable: true, ...tail }) } }),
    } }),
    store: lit({ children: { success: lit({ children: { score: lit({ children: {
      targets: arg("minecraft:score_holder", { properties: { amount: "multiple" }, children: { objective: arg("minecraft:objective", tail) } }),
    } }) } }) } }),
  } }),
  return: lit({ children: { run: lit() } }),
  say: lit({ children: { message: arg("minecraft:message", { executable: true }) } }),
  particle: lit({ children: { name: arg("minecraft:particle", { executable: true, children: { pos: arg("minecraft:vec3", { executable: true }) } }) } }),
  playsound: lit({ children: { sound: arg("minecraft:resource_location", { children: { master: lit({ children: { targets: players } }) } }) } }),
  stopsound: lit({ children: { targets: players } }),
} };
const parser = new CommandParser(tree, { textFormat: "snbt" });
const judge = (source: string) => {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(parsed.error.message);
  return effectOnly(toCommandIR(source, parsed.nodes));
};

describe("粒子・音だけの行（#1798）", () => {
  it.each([
    ["particle flame ~ ~ ~", { command: "particle", id: "minecraft:flame" }],
    ["execute as @a if entity @s run particle flame ~ ~ ~", { command: "particle", id: "minecraft:flame" }],
    ["playsound demo:a master @a", { command: "playsound", id: "demo:a" }],
    ["stopsound @a", { command: "stopsound" }],
  ])("%s は粒子・音だけ", (source, expected) => expect(judge(source)).toEqual(expected));

  it.each([
    "say a",
    "execute store success score #a s run particle flame ~ ~ ~",
    "return run particle flame ~ ~ ~",
    "execute as @a run return run playsound demo:a master @a",
    "execute summon pig run particle flame ~ ~ ~",
    "execute if function demo:a run particle flame ~ ~ ~",
  ])("%s は成否が使われるか、ほかの状態を変え得る（#135）", source => expect(judge(source)).toBeUndefined());

  it("事前に解析できないマクロは、行頭の命令だけで決める", () => {
    expect(macroEffectOnly("$particle dust{color:[$(r),0,0],scale:1} ~ ~ ~")).toEqual({ command: "particle", id: "minecraft:dust" });
    expect(macroEffectOnly("$particle $(p) ~ ~ ~")).toEqual({ command: "particle" });
    expect(macroEffectOnly("$particle demo:$(p) ~ ~ ~")).toEqual({ command: "particle" });
    expect(macroEffectOnly("$stopsound someone $(s)")).toEqual({ command: "stopsound" });
    for (const line of ["$return run particle $(p)", "$execute store success score #a s run particle $(p)", "$$(c) flame"]) expect(macroEffectOnly(line)).toBeUndefined();
  });

  it("条件付きブロックと比較器が成否を読むブロックを、チェーンの中の次のブロックを含めて集める", () => {
    const block = (x: number, conditional = false): CommandBlockInfo =>
      ({ dimension: "minecraft:overworld", pos: [x, 0, 0], kind: "chain", facing: "east", conditional, auto: true, command: "say a", trackOutput: true });
    const comparator: Comparator = { dimension: "minecraft:overworld", pos: [9, 0, 1], facing: "north" };
    expect([...successReadBlocks([block(0), block(1, true), block(2)], [comparator])].sort()).toEqual(["minecraft:overworld 0,0,0", "minecraft:overworld 9,0,0"]);
  });
});

describe("合成のワールドのコマンドブロック（#1798）", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  type Block = { x: number; z: number; command?: string; chain?: boolean; conditional?: boolean };

  /** 南向きのコマンドブロックと、command のない位置に置いた南向きの比較器 */
  function convert(blocks: Block[]): ConvertReport {
    const dir = mkdtempSync(join(tmpdir(), "je2be-effect-"));
    dirs.push(dir);
    mkdirSync(join(dir, "region"));
    writeFileSync(join(dir, "level.dat"), gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: nbt.compound({ DataVersion: nbt.int(fixedJavaDataVersion) }) }) }, "java")));
    const palette = [nbt.compound({ Name: nbt.string("minecraft:air") })], states = new BigInt64Array(256);
    for (const [index, { x, z, command, chain, conditional }] of blocks.entries()) {
      palette.push(nbt.compound({
        Name: nbt.string(command === undefined ? "minecraft:comparator" : chain ? "minecraft:chain_command_block" : "minecraft:command_block"),
        Properties: nbt.compound({ facing: nbt.string("south"), ...(command === undefined ? {} : { conditional: nbt.string(String(!!conditional)) }) }),
      }));
      const i = z * 16 + x;
      states[i >> 4] = states[i >> 4]! | (BigInt(index + 1) << BigInt((i % 16) * 4));
    }
    const body = writeNbt({ name: "", tag: nbt.compound({
      xPos: nbt.int(0), zPos: nbt.int(0),
      sections: nbt.list("compound", [nbt.compound({ Y: nbt.byte(0), block_states: nbt.compound({ palette: nbt.list("compound", palette), data: { type: "longArray", value: states } }) })]),
      block_entities: nbt.list("compound", blocks.map(({ x, z, command }) => nbt.compound({
        id: nbt.string(command === undefined ? "minecraft:comparator" : "minecraft:command_block"), x: nbt.int(x), y: nbt.int(0), z: nbt.int(z),
        ...(command === undefined ? {} : { Command: nbt.string(command), auto: nbt.byte(1), powered: nbt.byte(0), SuccessCount: nbt.int(0) }),
      }))),
    }) }, "java");
    const sectors = Math.ceil((body.length + 5) / 4096), region = Buffer.alloc((2 + sectors) * 4096);
    region.writeUInt32BE((2 << 8) | sectors, 0);
    region.writeUInt32BE(body.length + 1, 8192);
    region[8196] = 3;
    region.set(body, 8197);
    writeFileSync(join(dir, "region", "r.0.0.mca"), region);
    const commandsJson = join(dir, "commands.json"), blocksJson = join(dir, "blocks.json");
    writeFileSync(commandsJson, JSON.stringify(tree));
    writeFileSync(blocksJson, "{}");
    const mappings = new MappingLookup({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [], items: [], particles: { "minecraft:flame": "minecraft:basic_flame_particle" } });
    const { report } = prepareWorldCommands(dir, { commandsJson, blocksJson, mappingsJson: "" }, mappings, { datapacks: { schemaVersion: 1, packs: [] }, nativeCommands: [] });
    return {
      scores: { objectives: 0, participants: 0, skipped: [] }, storage: { entries: 0, errors: [] }, entities: { scheduled: 0, skipped: [], fields: [] },
      datapacks: { functions: 0, omitted: [], nativeLines: { delegated: 0, undelegated: 0 }, diagnostics: [] }, commands: report,
    };
  }

  const lost = "particle demo:none ~ ~ ~";
  const world: Block[] = [
    // 単独：失敗する粒子、近似する粒子
    { x: 0, z: 0, command: lost }, { x: 2, z: 0, command: "particle flame ~ ~ ~" },
    // 後ろの条件付きブロックが成否を読む
    { x: 4, z: 0, command: lost }, { x: 4, z: 1, command: "say a", chain: true, conditional: true },
    // 比較器が成否を読む
    { x: 6, z: 1, command: lost }, { x: 6, z: 0 },
    // execute store
    { x: 8, z: 0, command: `execute store success score #a s run ${lost}` },
  ];

  it("成否を使う粒子には effect が付かず、失敗する粒子は invisible、近似する粒子は cosmetic になる", () => {
    const warnings = collectWarnings(convert(world)).filter(w => w.severity !== "info");
    const effects = (x: number) => [...new Set(warnings.filter(w => w.where.includes(`(${x}, 0, `)).map(w => w.effect))];
    expect(effects(0)).toEqual(["invisible"]);
    expect(effects(2)).toEqual(["cosmetic"]);
    for (const x of [4, 8]) expect(effects(x), String(x)).toEqual([undefined]);
    expect(warnings.find(w => w.where.includes("(0, 0, 0)"))).toMatchObject({ severity: "action", subject: { kind: "particle", id: "demo:none" } });
    const compared = warnings.filter(w => w.where.includes("(6, 0, 1)"));
    expect(compared.length).toBeGreaterThan(0);
    expect(compared.every(w => w.effect === undefined)).toBe(true);
  });

  it("重大度別の件数は、区分を付ける前と変わらない", () => {
    // 変更前の変換器（4cf9aafc）で同じワールドを変換した件数
    const count = (severity: string) => collectWarnings(convert(world)).filter(w => w.severity === severity).length;
    expect([count("action"), count("caution"), count("info")]).toEqual([8, 1, 0]);
  });

  it("条件付きブロックだけを外すと、チェーンの粒子は invisible に戻る", () => {
    const report = convert(world.map(block => block.conditional ? { ...block, conditional: false } : block));
    const chain = collectWarnings(report).filter(w => w.severity !== "info" && w.where.includes("(4, 0, 0)"));
    expect(chain.some(w => w.effect === "invisible")).toBe(true);
    expect(renderMarkdownReport(report, collectWarnings(report), { converterVersion: "test", chunkerVersion: "1", mappingJavaVersion: "26.3" })).toContain("| 粒子 demo:none | ");
  });
});
