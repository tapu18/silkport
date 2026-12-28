// 記録済みのワールド（packages/bridge/src/saved-data/worlds/）を隣り合う版で比べる（#1786）。サーバーは起動しない。
// 使い方: node tools/compare-saved-data.ts shapes|readings|reports [前の版 後の版]
//   shapes: 保存された NBT のキーと型。readings: 変換器の読み取りの結果。reports: 変換レポートの警告（npm run setup:grammars が要る）
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { collectWarnings, javaGrammarSources } from "@je2be/converter";
import { rewriteResources } from "../packages/bridge/src/rewrite-resources.ts";
import { conversionReport, differences, readings, recordedZip, savedNbt, shape } from "../packages/bridge/src/saved-data/read.ts";

/** 版によって場所が違う同じデータを、同じ名前にする。 */
const logical = (file: string) => /(region|entities)\/\*/.exec(file)?.[1] ?? (file.includes("command_storage") ? "command_storage" : file.split("/").pop()!.replace(".dat", ""));
/** 自然に湧いた個体。版の差ではない。 */
const natural = /strider|enderman|piglin/;

function shapes(version: string): string[] {
  const files = savedNbt(version);
  // エンティティとブロックエンティティの種類は、同じ項目をまとめて並べる。
  const found = new Map<string, Set<string>>();
  for (const [file, roots] of files) for (const root of roots) for (const path of shape(root)) {
    const type = /\[minecraft:(\w+)\]/.exec(path)?.[1] ?? "";
    const key = `[${logical(file)}] ${path.replace(/\[minecraft:\w+\]/, "[]")}`;
    if (!natural.test(path)) found.set(key, (found.get(key) ?? new Set()).add(type));
  }
  return [...[...files.keys()].map(file => `file ${file}`), ...[...found].flatMap(([path, types]) => [...types].map(type => type ? `${path} (${type})` : path))].sort();
}

function inWorld<T>(version: string, read: (directory: string) => T): T {
  const directory = mkdtempSync(join(tmpdir(), "je2be-saved-data-"));
  try {
    new AdmZip(recordedZip(version)).extractAllTo(directory, true);
    return read(directory);
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

const [kind, ...pair] = process.argv.slice(2);
const resources = kind === "reports" ? await rewriteResources() : undefined;
const readers: Record<string, (version: string) => unknown> = {
  shapes, readings: version => inWorld(version, readings),
  reports: version => collectWarnings(inWorld(version, directory => conversionReport(directory, resources!)) as Parameters<typeof collectWarnings>[0])
    .map(({ severity, code, where, what }) => `${severity} ${code} ${where.replace(/\(.*/, "")} ${what ?? ""}`).filter(line => !natural.test(line)).sort(),
};
const read = readers[kind ?? ""];
if (!read || pair.length === 1) throw new Error("usage: compare-saved-data.ts shapes|readings|reports [before after]");
const versions = pair.length ? pair : javaGrammarSources().map(({ version }) => version);
let before = read(versions[0]!);
for (const [i, version] of versions.entries()) {
  if (!i) continue;
  const after = read(version);
  console.log(`== ${versions[i - 1]} → ${version}`);
  for (const line of differences(before, after)) console.log(line);
  before = after;
}
