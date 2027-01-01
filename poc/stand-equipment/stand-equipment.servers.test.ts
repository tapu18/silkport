import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer } from "@je2be/bridge";
import { jsonLines } from "../../packages/bridge/src/poc-kit.ts";

const here = dirname(fileURLToPath(import.meta.url));
type Row = { name: string; [key: string]: unknown };

it("measures how the equipment of an armor stand leaves it", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-equip-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server", "@minecraft/server-gametest"] });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 63, 63] });
    try {
      await expect.poll(async () => (await bds.request("loaded", { pos: [60, -60, 60] })).result, { timeout: 10_000 }).toBe(true);
      bds.console("scriptevent probe:equip");
      await bds.waitForLog(line => line.includes("EQUIP_DONE") || line.includes("EQUIP_ERROR"), 60_000, "equipment probe");
      expect(bds.log.filter(line => line.includes("EQUIP_ERROR"))).toEqual([]);
      const rows = jsonLines<Row>(bds.log, "EQUIP_ROW");
      if (process.env.JE2BE_RECORD) writeFileSync(join(here, "results.json"), "[\n" + rows.map(row => JSON.stringify(row)).join(",\n") + "\n]\n");
      expect(rows).toEqual(JSON.parse(readFileSync(join(here, "results.json"), "utf8")));
    } finally { await bds.stop(); }
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 120_000);
