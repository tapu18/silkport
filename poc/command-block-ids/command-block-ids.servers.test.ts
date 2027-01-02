// #2202: コマンドが受け付けないブロック ID を、対応表の全 ID で測る。JE2BE_BLOCK_IDS_RECORD=1 で結果を書き直す。
// 変換器の一覧との照合は packages/bridge/src/unnamed-blocks.data.test.ts。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.bedrock.json");
type Row = {bedrock: {id: string; states: Record<string, string | number | boolean>}};

it("records which block IDs of the table the BE commands reject", async () => {
  const targets = new Map<string, string>();
  for (const {bedrock: {id, states}} of (JSON.parse(readFileSync(paths.mappings, "utf8")) as {blocks: Row[]}).blocks) {
    if (!targets.has(id)) targets.set(id, Object.keys(states).length ? ` [${Object.entries(states).map(([key, value]) => `"${key}"=${JSON.stringify(value)}`).join(",")}]` : "");
  }
  const pack = mkdtempSync(join(tmpdir(), "je2be-command-block-ids-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"],
      define: {TARGETS: JSON.stringify([...targets].map(([id, states]) => ({id, states})))}});
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 63, 63]});
    try {
      bds.console("scriptevent probe:ids go");
      await bds.waitForLog(line => /IDS \{"name":"end"|ran with error/.test(line), 90_000, "probe");
    } finally { await bds.stop(); }
    const rows = jsonLines(bds.log, "IDS").slice(0, -1);
    if (process.env.JE2BE_BLOCK_IDS_RECORD) writeFileSync(file, `[\n${rows.map(row => "  " + JSON.stringify(row)).join(",\n")}\n]\n`);
    expect(rows).toEqual(JSON.parse(readFileSync(file, "utf8")));
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 150_000);
