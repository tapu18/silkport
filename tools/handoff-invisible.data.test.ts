import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, it, onTestFinished } from "vitest";
import { paths, repoRoot } from "../packages/bridge/src/paths.ts";
import { nbt, writeBedrockLevelDat, writeNbt } from "../packages/core/src/index.ts";
import { collectWarnings } from "../packages/converter/src/convert-report.ts";
import { convertWorld } from "../packages/converter/src/convert.ts";
import { fixedJavaDataVersion } from "../packages/converter/src/java-grammars.ts";
import { packageMcworld } from "../packages/converter/src/convert-output.ts";
import { invisibleMarkdown, invisibleNote, resourcePackNames, summarizeInvisible, type InvisibleReport } from "./handoff-invisible.ts";

/** A Java world with one function, converted with the real grammar and a stand-in for Chunker that writes only level.dat. */
function converted(lines: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "je2be-handoff-invisible-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const world = join(dir, "java"), pack = join(world, "datapacks", "demo");
  mkdirSync(join(pack, "data/demo/function"), { recursive: true });
  writeFileSync(join(pack, "data/demo/function/show.mcfunction"), lines.join("\n") + "\n");
  writeFileSync(join(pack, "pack.mcmeta"), JSON.stringify({ pack: { pack_format: 101 } }));
  const packs = nbt.compound({ Enabled: nbt.list("string", [nbt.string("file/demo")]), Disabled: nbt.list("string", []) });
  writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: nbt.compound({ DataVersion: nbt.int(fixedJavaDataVersion), DataPacks: packs }) }) }, "java")));
  const level = join(dir, "level.dat"), java = join(dir, "java.sh"), out = join(dir, "bedrock"), archive = join(dir, "demo.mcworld");
  writeFileSync(level, writeBedrockLevelDat({ storageVersion: 10, root: { name: "", tag: nbt.compound({}) } }));
  writeFileSync(java, `#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done\nmkdir -p "$2"\ncp '${level}' "$2/level.dat"\n`);
  chmodSync(java, 0o755);
  const chunkerJar = join(dir, "chunker.jar");
  writeFileSync(chunkerJar, "");
  const rewrite = { commandsJson: paths.commandsReport, blocksJson: paths.blocksReport, mappingsJson: join(repoRoot, "servers/mappings/mappings.json"), overrides: { commandsJson: paths.commandsReport } };
  const report = convertWorld(world, out, { java, chunkerJar, rewrite });
  packageMcworld(out, archive);
  return summarizeInvisible({ ...report, warnings: collectWarnings(report) }, resourcePackNames(archive));
}
const missing = 'summon block_display ~ ~ ~ {block_state:{id:"minecraft:demo_without_model"}}';
const particle = "particle minecraft:demo_missing ~ ~ ~";

it.skipIf(process.platform === "win32")("自作のワールドの、モデルのない表示と BE にない粒子を 1 行ずつ出し、パックがないことを知らせる", () => {
  const invisible = converted([missing, particle]);
  const text = invisibleMarkdown([{ file: "demo.mcworld", invisible }]);
  expect(text.filter((line) => line.startsWith("| demo.mcworld |"))).toEqual([
    "| demo.mcworld | 粒子 | minecraft:demo_missing | 1 | 0 |",
    "| demo.mcworld | 表示エンティティのモデル | minecraft:demo_without_model | 1 | 0 |",
  ]);
  expect(text).toContain("- demo.mcworld: `je2be_mannequin`");
  expect(text.at(-1)).toContain("**demo.mcworld: アイテム・ブロックの表示エンティティがあるのに、表示モデルのパック（`je2be_display`）がない**（保存済みの個体 0、警告のあるコマンド 1 行）");
  expect(invisibleNote(invisible)).toBe("（見えないもの 2 種）");
});

it.skipIf(process.platform === "win32")("表示モデルのパックがあれば名前を出し、ない旨の行は出さない", () => {
  const invisible = converted([missing, 'summon block_display ~ ~ ~ {block_state:{id:"minecraft:stone"}}']);
  expect(invisible.packs).toEqual(["je2be_display", "je2be_mannequin"]);
  expect(invisible).not.toHaveProperty("displaysWithoutPack");
  expect(invisibleMarkdown([{ file: "demo.mcworld", invisible }]).at(-1)).toBe("- demo.mcworld: `je2be_display`、`je2be_mannequin`");
});

it("保存済みの個体を行と分けて数え、文字の表示だけならパックを求めない", () => {
  const field = (type: string, x: number, name = "display") => ({ type, field: name, dimension: "minecraft:overworld", pos: { x, y: 0, z: 0 } });
  const saved = (where: string) => ({ effect: "invisible" as const, subject: { kind: "model" as const, id: "demo:a|b" }, area: "entity" as const, where, what: "minecraft:item_display の display" });
  const report: InvisibleReport = {
    warnings: [saved("1"), saved("1"), saved("2"), { ...saved("f"), area: "datapack" }, { ...saved("3"), effect: "cosmetic" }],
    entities: { fields: [field("minecraft:item_display", 1), field("minecraft:item_display", 1), field("minecraft:block_display", 2), field("minecraft:text_display", 3), field("minecraft:item_display", 4, "Glowing")] },
  };
  const invisible = summarizeInvisible(report, ["je2be_mannequin"]);
  expect(invisible).toEqual({ kinds: [{ kind: "model", id: "demo:a|b", lines: 1, entities: 2 }], packs: ["je2be_mannequin"], displaysWithoutPack: { entities: 2, lines: 0 } });
  expect(invisibleMarkdown([{ file: "x", invisible }])).toContain("| x | 表示エンティティのモデル | demo:a\\|b | 1 | 2 |");
  const text = summarizeInvisible({ warnings: [], entities: { fields: [field("minecraft:text_display", 3)] } }, []);
  expect(text).toEqual({ kinds: [], packs: [] });
  expect(invisibleNote(text)).toBe("");
  expect(invisibleMarkdown([{ file: "x", invisible: text }])).toContain("なし。");
});
