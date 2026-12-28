// #1787: 擬似プレイヤーの navigateToLocation の isFullPath が何を「届く」とするか。JE2BE_NAVIGATION_RECORD=1 で結果を書き直す。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.json");

it("records which ways a simulated player's path search calls complete, and which it walks", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-navigation-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
    const bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 303, 63]});
    try {
      bds.console("scriptevent probe:paths");
      await bds.waitForLog(line => /NAV_(DONE|FAILED)|ran with error/.test(line), 90_000, "probe");
    } finally { await bds.stop(); }
    if (process.env.JE2BE_NAVIGATION_LOG) writeFileSync(process.env.JE2BE_NAVIGATION_LOG, bds.log.join("\n"));
    expect(jsonLines(bds.log, "NAV_BUILD")).toEqual([]);
    const lines = (tag: string) => jsonLines<Record<string, unknown>>(bds.log, tag).map(({ms: _, ...one}) => one);
    const result = {lanes: lines("NAV_LANE"), far: lines("NAV_FAR"), detours: lines("NAV_DETOUR"), heights: lines("NAV_HEIGHT"), states: lines("NAV_STATE"), stop: lines("NAV_STOP"), poses: lines("NAV_POSE")};
    if (process.env.JE2BE_NAVIGATION_RECORD) writeFileSync(file, `{\n${Object.entries(result).map(([key, rows]) => `"${key}": [\n${rows.map(row => ` ${JSON.stringify(row)}`).join(",\n")}\n]`).join(",\n")}\n}\n`);
    expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 180_000);
