// #1941: BE の spreadplayers の高さ・中心・間隔・置ける場所を BDS で記録する。
// JE2BE_SPREADPLAYERS_RECORD=1 で results.bedrock.json を書き直す。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.bedrock.json");

it("records where BE spreads entities", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-spreadplayers-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"] });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 63, 63] });
    try {
      bds.console("scriptevent probe:run");
      await bds.waitForLog(line => /SPREAD_DONE|ran with error|Unhandled/.test(line), 60_000, "probe");
    } finally { await bds.stop(); }
    console.log(bds.log.find(line => line.includes("TIMED")));
    const result = Object.fromEntries(jsonLines<{ key: string; value: unknown }>(bds.log, "SPREAD").map(({ key, value }) => [key, value]));
    expect(bds.log.some(line => line.includes("SPREAD_DONE")), bds.log.slice(-5).join("\n")).toBe(true);
    if (process.env.JE2BE_SPREADPLAYERS_RECORD) writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
    expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 180_000);
