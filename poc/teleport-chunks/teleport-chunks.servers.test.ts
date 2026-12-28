// #1809: 擬似プレイヤーのテレポート先のチャンクが読み込まれる条件。JE2BE_TELEPORT_CHUNKS_RECORD=1 で結果を書き直す。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.json");

it("records where the chunks around a teleported simulated player load", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-teleport-chunks-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
    let bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 15, 15]});
    try {
      const run = async (step: string) => {
        bds.console(`scriptevent probe:${step}`);
        await bds.waitForLog(line => /CHUNKS_(DONE|FAILED)|ran with error/.test(line), 90_000, step);
        expect(bds.log.filter(line => /CHUNKS_FAILED|ran with error/.test(line))).toEqual([]);
      };
      await run("generate");
      // Nothing is left in memory: the generated chunks come from the disk.
      bds = await bds.restart();
      await run("teleport");
    } finally { await bds.stop(); }
    const sites = jsonLines<Record<string, unknown>>(bds.log, "CHUNKS_SITE");
    console.log(sites.map(site => JSON.stringify(site)).join("\n"));
    // How long it takes varies.
    const result = sites.map(({ticks: _, ...site}) => site);
    if (process.env.JE2BE_TELEPORT_CHUNKS_RECORD) writeFileSync(file, `[\n${result.map(row => ` ${JSON.stringify(row)}`).join(",\n")}\n]\n`);
    expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 240_000);
