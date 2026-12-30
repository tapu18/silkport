import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { buildMcstructure, commandBlock } from "@je2be/core";
import { BedrockServer, jsonLines, writeStructure } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url));
const blocks = {
  reader: "execute at @e[tag=held] run tp @e[tag=reader] ^ ^ ^4",
  small: "execute as @e[tag=turn_small] at @s run tp @s ~ ~ ~ 0 5",
  large: "execute as @e[tag=turn_large] at @s run tp @s ~ ~ ~ 0 45",
};
type Row = {tick: number; held: number; block: number; small: number; large: number};

it("orders command blocks, scripts and the pitch that armor stands lose every tick (#603)", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-pitch-order-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "order-probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server"]});
    for (const [name, command] of Object.entries(blocks)) {
      writeStructure(pack, `pitch_${name}`, buildMcstructure({size: [1, 1, 1], blocks: [commandBlock({pos: [0, 0, 0], kind: "repeat", command, facing: 3, alwaysActive: true})]}));
    }
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 31, 31]});
    try {
      await expect.poll(async () => (await bds.exec("fill 0 89 0 31 89 31 stone")).result?.successCount, {timeout: 20_000}).toBe(1);
      for (const [index, name] of Object.keys(blocks).entries()) expect((await bds.exec(`structure load je2be:pitch_${name} ${20 + index * 2} 90 20`)).result?.successCount).toBe(1);
      bds.console("scriptevent probe:order start");
      await bds.waitForLog(line => line.includes("ORDER_DONE"), 30_000, "pitch order");
      const rows = jsonLines<Row>(bds.log, "ORDER_ROW");
// Command blocks run before the entity tick, and scripts after it: only the scripts see the stand 10 degrees back.
      expect(rows.length).toBeGreaterThan(10);
      for (const {tick, held, block} of rows) expect([held, block], `tick ${tick}`).toEqual([-50, expect.closeTo(-60, 1)]);
      const turned = rows.find(({tick}) => tick === 11)!;
      expect([turned.small, turned.large]).toEqual([0, 35]);
      expect(jsonLines(bds.log, "ORDER_STEEP")).toEqual([{setRotation: 90, plainTp: 90, again: 90, plainTeleport: 89, teleport: 89, tp: 89, up: -89, facing: 90, exact: expect.closeTo(33.3, 4)}]);
    } finally { await bds.stop(); }
  } finally { rmSync(pack, {recursive: true, force: true}); }
});
