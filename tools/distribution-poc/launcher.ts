// 配布形の試作（#352）の入口。ワールドの版を読み、足りない資材だけを同意の後に用意してから変換する。
// 製品の setup:converter と convert の CLI を、別プロセスでそのまま動かす。
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { fixedJavaVersion, javaGrammarSources, JavaWorld, loadJavaGrammars, missingGrammarGuidance } from "@je2be/converter";
import { extractWorldZip } from "../../packages/converter/src/world-zip.ts";

const app = fileURLToPath(new URL("../../", import.meta.url));
const run = (name: string, args: string[]): void => {
  const started = performance.now();
  const { status } = spawnSync(process.execPath, [join(app, name), ...args], { stdio: "inherit" });
  console.error(`[${name}] ${((performance.now() - started) / 1000).toFixed(1)} 秒`);
  if (status !== 0) process.exit(status ?? 1);
};

function dataVersionOf(input: string): number | undefined {
  if (!statSync(input).isFile()) return new JavaWorld(input).dataVersion();
  const work = mkdtempSync(join(tmpdir(), "silkport-"));
  try {
    extractWorldZip(input, join(work, "java"));
    return new JavaWorld(join(work, "java")).dataVersion();
  } finally { rmSync(work, { recursive: true, force: true }); }
}

async function accepted(): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^(?:y|yes|はい)$/i.test((await prompt.question("同意しますか？ [y/N] ")).trim()); } finally { prompt.close(); }
}

const flag = "--accept-mojang-eula";
const [input, ...rest] = process.argv.slice(2).filter(arg => arg !== flag);
if (!input || !existsSync(input)) {
  console.error("使い方: silkport <配布ZIP|Javaワールド> [--out <出力.mcworld>]");
  process.exit(2);
}
const dataVersion = dataVersionOf(input);
const release = javaGrammarSources().find(source => source.dataVersion === dataVersion);
if (!release) {
  console.error(missingGrammarGuidance({ dataVersion }));
  process.exit(1);
}
const installed = new Set(loadJavaGrammars().map(grammar => grammar.version));
if (![release.version, fixedJavaVersion].every(version => installed.has(version)) || !existsSync(join(app, "servers/mappings/mappings.json"))) {
  console.log(`初回の準備: Java ${release.version} のワールドの変換に、Mojang の server.jar などを取得します。\nMinecraft EULA: https://aka.ms/MinecraftEULA`);
  if (!process.argv.includes(flag) && !await accepted()) {
    console.error("同意がないため、何も取得せずに終わります。");
    process.exit(1);
  }
  run("setup.mjs", [flag, release.version]);
}
run("cli.mjs", ["convert", input, ...rest]);
