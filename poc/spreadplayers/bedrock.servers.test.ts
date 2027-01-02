// #1941: BE の spreadplayers の高さ・中心・間隔・置ける場所を BDS で記録する。
// JE2BE_SPREADPLAYERS_RECORD=1 で results.bedrock.json を書き直す。
// JE2BE_SPREADPLAYERS_RATES=<回数> で、間隔と範囲の各組の成功回数を測り、results.bedrock-rates.json を書き直す（#2259）。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.bedrock.json");

async function probe(event: string, timeout: number) {
  const pack = mkdtempSync(join(tmpdir(), "je2be-spreadplayers-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"] });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 63, 63] });
    try {
      bds.console(`scriptevent ${event}`);
      await bds.waitForLog(line => /SPREAD_DONE|ran with error|Unhandled/.test(line), timeout, "probe");
    } finally { await bds.stop(); }
    expect(bds.log.some(line => line.includes("SPREAD_DONE")), bds.log.slice(-5).join("\n")).toBe(true);
    return { log: bds.log, result: Object.fromEntries(jsonLines<{ key: string; value: unknown }>(bds.log, "SPREAD").map(({ key, value }) => [key, value])) };
  } finally { rmSync(pack, { recursive: true, force: true }); }
}

it("records where BE spreads entities", async () => {
  const { log, result } = await probe("probe:run", 60_000);
  console.log(log.find(line => line.includes("TIMED")));
  if (process.env.JE2BE_SPREADPLAYERS_RECORD) writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
  expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
}, 180_000);

const times = Number(process.env.JE2BE_SPREADPLAYERS_RATES ?? 0);
it.runIf(times > 0)("measures how often BE spreads entities at each distance and range", async () => {
  const { result } = await probe(`probe:rates ${times}`, 540_000);
  writeFileSync(join(here, "results.bedrock-rates.json"), `${JSON.stringify({ times, ok: result }, null, 1)}\n`);
}, 600_000);
