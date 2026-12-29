// #388: 使用頻度の低い命令（time・stopsound・spreadplayers・place・locate・enchant・msg など）の BE の受け皿を BDS で試す。
// JE2BE_LOW_FREQUENCY_RECORD=1 で results.bedrock.json を書き直す（台帳の上書きの根拠）。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.bedrock.json");
const helpNames = ["time", "weather", "difficulty", "stopsound", "spreadplayers", "enchant", "locate", "place", "msg", "me", "tick", "worldborder", "defaultgamemode", "music", "dialogue", "playanimation", "daylock"];

it("records what BE offers for the low-frequency commands", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-low-frequency-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"] });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 111, 111] });
    try {
      for (const name of helpNames) {
        bds.console(`help ${name}`);
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      bds.console("scriptevent probe:run");
      await bds.waitForLog(line => /LOWFREQ_(DONE|FAILED)|ran with error/.test(line), 60_000, "probe");
    } finally {
      await bds.stop();
      if (process.env.JE2BE_LOW_FREQUENCY_LOG) writeFileSync(process.env.JE2BE_LOW_FREQUENCY_LOG, bds.log.join("\n"));
    }
    const result = Object.fromEntries(jsonLines<{ key: string; value: unknown }>(bds.log, "LOWFREQ").map(({ key, value }) => [key, value]));
    expect(bds.log.filter(line => line.includes("LOWFREQ_FAILED"))).toEqual([]);
    if (process.env.JE2BE_LOW_FREQUENCY_RECORD) writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
    expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 180_000);
