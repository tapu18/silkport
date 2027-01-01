// Every reason a report gives for a data pack line that fails or differs must reach the Markdown in Japanese (#1498).
// The input is what the scenarios run, judged by the converter, plus lines for reasons that no scenario has.
import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { MappingLookup, nbt, writeNbt } from "@je2be/core";
import { collectDatapacks, collectWarnings, describeDetail, renderMarkdownReport, statesReason, type ConvertReport } from "@je2be/converter";
import { describe, expect, it, vi } from "vitest";
import { paths, repoRoot } from "./paths.ts";

const { java } = JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as { java: { version: string; dataVersion: number; packFormat: number; packMinor: number } };

// CI does not run setup:grammars before the Node tests. The report of setup:servers holds the same command tree.
vi.mock("../../converter/src/java-grammars.ts", async original => ({
  ...await original<object>(),
  loadJavaGrammars: () => [{ ...java, textFormat: "snbt", source: { functionDirectory: "function" }, commandsPath: paths.commandsReport,
    commandsSha256: createHash("sha256").update(readFileSync(paths.commandsReport)).digest("hex") }],
}));

/** Where each kind of definition goes under `data/<namespace>/`. */
const DIRECTORIES: Record<string, string> = {
  functions: "function", predicates: "predicate", lootTables: "loot_table", advancements: "advancement", recipes: "recipe",
  functionTags: "tags/function", blockTags: "tags/block", entityTypeTags: "tags/entity_type",
};
type Pack = Record<string, Record<string, unknown>>;

/** All scenarios as one pack, with each line once: reading hundreds of packs and repeated lines takes most of a minute. */
function merged(packs: Pack[]): Pack {
  const result: Pack = {}, seen = new Set<string>();
  for (const [index, pack] of packs.entries()) for (const kind of Object.keys(DIRECTORIES)) for (const [id, body] of Object.entries(pack[kind] ?? {})) {
    const target = result[kind] ??= {};
    if (kind !== "functions") { target[id] ??= body; continue; }
    const lines = body as string[], continued = lines.some(line => line.endsWith("\\"));
    // A name used by an earlier scenario keeps that body for its callers; this one is only read.
    target[Object.hasOwn(target, id) ? `s${index}:${id.replace(":", "/")}` : id] = continued ? lines : lines.filter(line => !seen.has(line) && seen.add(line));
  }
  return result;
}

function diagnose(pack: Pack) {
  const world = mkdtempSync(join(tmpdir(), "je2be-report-details-"));
  try {
    const write = (path: string, content: string | Uint8Array) => {
      const file = join(world, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    };
    write("level.dat", gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: nbt.compound({
      DataVersion: nbt.int(java.dataVersion), DataPacks: nbt.compound({ Enabled: nbt.list("string", [nbt.string("file/p")]), Disabled: nbt.list("string", []) }),
    }) }) }, "java")));
    write("datapacks/p/pack.mcmeta", JSON.stringify({ pack: { description: "", min_format: 1, max_format: 9999 } }));
    for (const [kind, directory] of Object.entries(DIRECTORIES)) for (const [id, body] of Object.entries(pack[kind] ?? {})) {
      const [namespace, path] = id.includes(":") ? id.split(":") : ["minecraft", id];
      const file = `datapacks/p/data/${namespace}/${directory}/${path}`;
      if (kind === "functions") write(`${file}.mcfunction`, (body as string[]).join("\n"));
      else write(`${file}.json`, JSON.stringify(kind.endsWith("Tags") && Array.isArray(body) ? { values: body } : body));
    }
    const mappings = new MappingLookup(JSON.parse(readFileSync(paths.mappings, "utf8")));
    return collectDatapacks(world, { mappings, blocksJson: paths.blocksReport }).report;
  } finally { rmSync(world, { recursive: true, force: true }); }
}

const empty: ConvertReport = {
  scores: { objectives: 0, participants: 0, skipped: [] }, storage: { entries: 0, errors: [] },
  entities: { entries: 0, fields: [], skipped: [] }, datapacks: { functions: 0, omitted: [], nativeLines: { delegated: 0, undelegated: 0 }, diagnostics: [] },
} as unknown as ConvertReport;
const warningsOf = (datapacks: ReturnType<typeof diagnose>) =>
  // A diagnostic without `error` has nothing to say beyond its code.
  collectWarnings({ ...empty, datapacks: { ...datapacks, diagnostics: datapacks.diagnostics.filter(({ error }) => error) } }).filter(({ severity }) => severity !== "info");
/** The warnings whose Markdown says less than their JSON. */
const unexplained = (warnings: ReturnType<typeof warningsOf>) => [...new Set(warnings
  .filter(({ code, detail }) => detail && !statesReason(code) && describeDetail(code, detail) === undefined).map(({ code, detail }) => `${code}: ${detail}`))].sort();

/** English words of the internal reasons. IDs, keys and command words that a sentence quotes are not in the list. */
const INTERNAL = /\b(?:unsupported|cannot|is not|does not|only when|requires|ambiguous|supported|exposed|unavailable|Bedrock [a-z]+)\b/;

describe.skipIf(!existsSync(paths.commandsReport) || !existsSync(paths.mappings))("reasons in the Markdown report", () => {
  it("explains every reason that the lines of the scenarios give", () => {
    const packs = globSync("scenarios/**/*.json", { cwd: repoRoot }).filter(file => !file.endsWith(".java.json")).sort()
      .map(file => (JSON.parse(readFileSync(join(repoRoot, file), "utf8")) as { datapack?: Pack }).datapack).filter(pack => pack !== undefined);
    const warnings = warningsOf(diagnose(merged(packs)));
    expect(warnings.length).toBeGreaterThan(500);
    expect(unexplained(warnings), "Add the reason to convert-report/detail-rules.ts").toEqual([]);
    const leaked = warnings.map(({ code, detail }) => describeDetail(code, detail!) ?? "").filter(text => INTERNAL.test(text));
    expect([...new Set(leaked)].sort()).toEqual([]);
  });

  it("reports spreadplayers with respectTeams true, also in a macro, and only that (#1941)", () => {
    const report = diagnose({ functions: { "t:a": ["spreadplayers 0 0 1 10 false @a", "$spreadplayers $(x) $(z) 1 10 under 64 false @a[tag=$(tag)]", "spreadplayers 0 0 1 10 true @a", "$spreadplayers $(x) 0 1 10 true @a"] } });
    expect(report.nativeLines).toEqual({ delegated: 0, undelegated: 0 });
    expect(report.diagnostics.map(({ path }) => path)).toEqual([3, 4].map(line => `data/t/function/a.mcfunction:${line}`));
    expect(warningsOf(report).map(({ code }) => code)).toEqual(["DP_RUNTIME_COMMAND_SPREAD_TEAMS", "DP_RUNTIME_COMMAND_SPREAD_TEAMS"]);
  });

  // One line for each kind of reason. The text is a part of the sentence in the Markdown.
  const lines: [line: string, text: string][] = [
    ["data get entity @s", "NBT 全体を読んでいる"],
    ["data get entity @s Brain", "Brain は読み取れない"],
    ["data get entity @s HandDropChances", "落とす確率"],
    ["data get entity @s DisabledSlots", "スロットの固定"],
    ["data get entity @s Silent", "音を出さない設定"],
    ["data get entity @s Item.components.\"minecraft:lore\"", "minecraft:lore は読み取れない"],
    ["data get entity @a[limit=1] HandItems[0]", "HandItems"],
    ["data get entity @n[type=cow] equipment.head", "minecraft:cow の装備"],
    ["data modify entity @s OnGround set value 1b", "接地の状態"],
    ["data modify entity @s FallDistance set value 1f", "落下距離"],
    ["data modify entity @s Brain set value {}", "書き換え先"],
    ["data merge entity @s {Brain:{}}", "Brain は書き換えられない"],
    ["data merge entity @s {Item:{id:\"stone\",count:1},Tags:[\"a\"]}", "同時に書き換えている"],
    ["data remove entity @s Pos", "取り除く対象"],
    ["data remove entity @s variant", "絵柄"],
    ["data modify entity @s Item.foo set value 1", "id・count・components だけ"],
    ["data modify entity @s Item.id.a set value 1", "Item.id の中"],
    ["data remove entity @s Item.components", "直接書くとき"],
    ["data remove entity @s Item.components.\"minecraft:max_damage\"", "取り除けない"],
    ["data modify entity @s Item.components.\"minecraft:food\".nutrition set value 1", "一部だけ"],
    ["data modify entity @s SelectedItem set value {}", "Java でも書き換えられない"],
    ["data modify entity @s {} set value {}", "NBT 全体は書き換えられない"],
    ["data modify entity @s Health append value 1", "操作・取得元の組み合わせ"],
    ["data modify entity @s CustomName set from block 0 0 0 CustomName", "取得元のブロック: ブロックの CustomName は読み取れない"],
    ["data modify entity @s CustomName set from block 0 0 0", "取得元のブロック: ブロックの NBT 全体"],
    ["data modify entity @s transformation set value [1f,0f,0f,0f,0f,2f,0f,0f,0f,0f,1f,0f,0f,0f,0f,1f]", "行列"],
    ["execute store result entity @s Tags int 1 run time query gametime", "数を 1 つ入れられるキー"],
    ["execute if data entity @s {Item:{components:{\"minecraft:lore\":[]}}} run say a", "Item.components は条件で調べられない"],
    ["execute if entity @e[nbt={Brain:{}}] run say a", "Brain はセレクタの nbt="],
    ["execute if entity @e[type=cow,nbt={equipment:{}}] run say a", "プレイヤーと、type="],
    ["execute if data entity @e[type=zombie,limit=1] equipment.head.components run say a", "持たせたのでないアイテム"],
    ["execute if data entity @e[type=zombie,limit=1] equipment.head run say a", "持たせたのでないアイテム"],
    ["execute if entity @e[nbt={active_effects:[]}] run say a", "空であること"],
    ["execute if entity @e[nbt={active_effects:[{amplifier:1b}]}] run say a", "効果の id だけ"],
    ["execute if entity @e[nbt={active_effects:[{id:\"minecraft:glowing\"}]}] run say a", "minecraft:glowing に当たる効果"],
    ["data get block 0 0 0", "ブロックの NBT 全体"],
    ["data get block 0 0 0 BurnTime", "BurnTime は読み取れない"],
    ["data modify block 0 0 0 item set value {id:\"stone\"}", "item は書き換えられない"],
    ["data get block 0 0 0 Items.id", "Items はリスト"],
    ["data get block 0 0 0 Items[{tag:{}}]", "アイテムの tag"],
    ["data get block 0 0 0 Items[0].components.\"minecraft:lore\"", "minecraft:lore は読み取れない"],
    ["data get block 0 0 0 Items[0].components.\"minecraft:written_book_content\".pages", "記入済みの本の pages"],
    ["data get block 0 0 0 Lock", "1.21.2 から"],
    ["data merge block 0 0 0 {Items:[{Slot:0b,id:\"a:b\",count:1}]}", "a:b に当たる BE のアイテム"],
    ["execute if data entity @s equipment.head run say a", "対象がプレイヤーか armor_stand"],
  ];
  it("gives each kind of reason its own sentence", () => {
    const report = diagnose({ functions: Object.fromEntries(lines.map(([line], index) => [`t:f${index}`, [line]])) });
    const warnings = warningsOf(report);
    expect(unexplained(warnings)).toEqual([]);
    const missing = lines.flatMap(([line, text], index) => {
      const found = warnings.filter(({ where }) => where.includes(`/f${index}.mcfunction`));
      const markdown = renderMarkdownReport(empty, found, { converterVersion: "x", chunkerVersion: "x", mappingJavaVersion: "x" });
      expect(markdown, line).not.toMatch(/unsupported|cannot|is not/);
      return markdown.includes(text) ? [] : [{ line, text, details: found.map(({ code, detail }) => `${code}: ${detail}: ${describeDetail(code, detail!)}`) }];
    });
    expect(missing).toEqual([]);
  });
});
