// 変換器の CLI。
// 使い方: node packages/converter/src/cli.ts extract <Javaワールドのディレクトリ> [--summary] [--no-entities] [--blocks <blocks.json>]
//         node packages/converter/src/cli.ts context <Javaワールドのディレクトリ> (--function <ID> | --chain <次元> <x> <y> <z>)（Tier3 の1件の文脈。#977）
// extract で --blocks を省くと、ワールドの版の blocks.json（npm run setup:converter -- <版> で作る）を servers/ から探し、なければ固定版で代用する
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { child } from "@je2be/core";
import { loadBlockDefaults } from "./block-defaults.ts";
import { extractWorld } from "./extract.ts";
import { javaGrammarSources } from "./java-grammars.ts";
import { JavaWorld, readGzipNbt } from "./java-world.ts";
import { missingGrammarGuidance } from "./grammar-guidance.ts";
import { installedBlocksJson } from "./world-grammar.ts";
import { conversionResources, convertOutput } from "./convert-output.ts";
import { collectRewriteContext, type ContextTarget } from "./rewrite-context.ts";

const [cmd, dir, ...flags] = process.argv.slice(2);
if (cmd === "convert" && dir) {
  try {
    const options: Record<string, string> = {};
    const supported = new Set(["out", "report", "java", "chunker", "commands", "blocks", "mappings", "rewrites"]);
    for (let i = 0; i < flags.length; i += 2) {
      const key = flags[i]!.replace(/^--/, "");
      const value = flags[i + 1];
      if (!flags[i]!.startsWith("--") || !supported.has(key) || !value || value.startsWith("--") || options[key] !== undefined) throw new Error("convert のオプションが不正です");
      options[key] = value;
    }
    console.log(JSON.stringify(convertOutput(dir, options.out, options), null, 2));
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
/** `--function <ID>` か `--chain <次元> <x> <y> <z>` と、資材の指定を読む。 */
function contextOptions(args: readonly string[]): { target: ContextTarget; resources: Record<string, string> } {
  let target: ContextTarget | undefined;
  const resources: Record<string, string> = {};
  for (let i = 0; i < args.length;) {
    const flag = args[i]!, value = args[i + 1];
    if (flag === "--function" && !target && value && !value.startsWith("-")) {
      target = { kind: "function", id: value.includes(":") ? value : `minecraft:${value}` };
      i += 2;
    } else if (flag === "--chain" && !target && value && !value.startsWith("-")) {
      const head = args.slice(i + 2, i + 5).map(axis => /^-?\d+$/.test(axis) ? Number(axis) : NaN);
      if (head.length !== 3 || head.some(Number.isNaN)) throw new Error("--chain には次元と先頭の座標（x y z）を指定してください");
      target = { kind: "chain", dimension: value.includes(":") ? value : `minecraft:${value}`, head: head as [number, number, number] };
      i += 5;
    } else if (/^--(?:commands|blocks|mappings|chunker)$/.test(flag) && value && !value.startsWith("--") && resources[flag.slice(2)] === undefined) {
      resources[flag.slice(2)] = value;
      i += 2;
    } else throw new Error("context のオプションが不正です");
  }
  if (!target) throw new Error("--function <ID> か --chain <次元> <x> <y> <z> を指定してください");
  return { target, resources };
}
if (cmd === "context" && dir) {
  try {
    const { target, resources } = contextOptions(flags);
    const { chunkerJar, rewrite } = conversionResources(new JavaWorld(dir).dataVersion(), resources);
    const text = JSON.stringify(collectRewriteContext(dir, target, { java: "", chunkerJar, rewrite })) + "\n";
    // パイプへの書き出しは非同期で、待たずに exit すると 64 KB で切れる
    await new Promise<void>((done, fail) => process.stdout.write(text, error => error ? fail(error) : done()));
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
if (cmd !== "extract" || !dir) {
  console.error("usage: node packages/converter/src/cli.ts extract <world-dir> [--summary] [--no-entities]\n       node packages/converter/src/cli.ts convert <world-dir|distribution.zip> [--out <directory|file.mcworld>] [--report <file.json>] [--rewrites <directory>]\n       node packages/converter/src/cli.ts context <world-dir> (--function <id> | --chain <dimension> <x> <y> <z>)");
  process.exit(2);
}
function findBlocksJson(world: string): string | undefined {
  const i = flags.indexOf("--blocks");
  if (i >= 0) return flags[i + 1];
  const servers = join(dirname(fileURLToPath(import.meta.url)), "../../../servers");
  const dataVersion = new JavaWorld(world).dataVersion();
  const found = installedBlocksJson(dataVersion, servers);
  if (found && !found.exact) console.error(`warning: DataVersion ${dataVersion ?? "不明"} の blocks.json がないため、固定版の既定状態で代用する。${missingGrammarGuidance({ dataVersion })}`);
  return found?.path;
}
/** 作品の版と、有効な組み込みのパック。検証シナリオの `java` にそのまま写せる（#1448）。固定した版にないワールドの version は null */
function sourceJava(world: string): { version: string | null; enabledPacks: string[] } {
  const data = child(readGzipNbt(join(world, "level.dat")), "Data");
  const version = child(data, "DataVersion"), enabled = child(child(data, "DataPacks"), "Enabled");
  return {
    version: javaGrammarSources().find(({ dataVersion }) => version?.type === "int" && dataVersion === version.value)?.version ?? null,
    enabledPacks: (enabled?.type === "list" ? enabled.value : []).flatMap((id) => id.type === "string" && id.value !== "vanilla" && !id.value.startsWith("file/") ? [id.value] : []),
  };
}
const blocks = findBlocksJson(dir);
if (!blocks) console.error("warning: blocks.json がない。既定値の状態が省かれたブロックの向きが取れない（npm run setup:converter -- --accept-mojang-eula で作る。Minecraft EULA への同意が必要）");
const x = extractWorld(dir, { entities: !flags.includes("--no-entities"), ...(blocks ? { blockDefaults: loadBlockDefaults(blocks) } : {}) });
if (flags.includes("--summary")) {
  const kinds: Record<string, number> = {};
  for (const c of x.commandBlocks) kinds[c.kind ?? "unknown"] = (kinds[c.kind ?? "unknown"] ?? 0) + 1;
  const lengths: Record<string, number> = {};
  for (const ch of x.chains) {
    const k = ch.length >= 11 ? "11+" : ch.length >= 4 ? "4-10" : ch.length >= 2 ? "2-3" : "1";
    lengths[k] = (lengths[k] ?? 0) + 1;
  }
  console.log(JSON.stringify({
    dataVersion: x.dataVersion,
    java: sourceJava(dir),
    dimensions: x.dimensions,
    commandBlocks: x.commandBlocks.length,
    kinds,
    chains: x.chains.length,
    chainLengths: lengths,
    orphanChainBlocks: x.orphanChainBlocks.length,
    objectives: x.scores.length,
    storage: Object.keys(x.storage).length,
    entities: x.entities.length,
  }, null, 2));
} else {
  console.log(JSON.stringify(x, null, 2));
}
