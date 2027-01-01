import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";

// #1162. JE2BE_END_RECORD=1 rewrites results.json.
const here = dirname(fileURLToPath(import.meta.url));
type Row = Record<string, any>;

it("tells entities that ended from those that were unloaded", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-end-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server"] });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 31, 31] });
    try {
      bds.console("scriptevent probe:end");
      await bds.waitForLog(line => /END_(?:DONE|ERROR)/.test(line), 120_000, "probe:end");
    } finally { await bds.stop(); }
    const rows = jsonLines<Row>(bds.log, "END_ROW");
    if (process.env.JE2BE_END_RECORD) writeFileSync(join(here, "results.json"), "[\n" + rows.map(row => JSON.stringify(row)).join(",\n") + "\n]\n");
    expect(bds.log.filter(line => line.includes("END_ERROR"))).toEqual([]);
    const of = (kind: string) => rows.filter(row => row.kind === kind), mobs = ["cow", "zombie", "slime", "bat"];
    expect(of("ended")).toHaveLength(36);
    for (const row of of("ended")) {
      const slow = mobs.includes(row.type) && row.way !== "remove()", name = `${row.type} ${row.way}`;
      // A mob that is killed stays for its death. Everything else is removed inside the command.
      expect(row, name).toMatchObject({ validAfter: slow, during: !slow, died: slow ? 0 : null, loadedThen: true, next: { found: false }, identity: { kept: false } });
      if (slow) expect(row.before, name).toBe(21); else expect(row.before, name).toBe(0);
    }
    // Also when the chunks are loaded again at once.
    for (const { type, tally } of of("unloaded")) for (const round of [0, 1, 2]) {
      const counts = Object.entries<number>(tally).filter(([key]) => key.startsWith(`round ${round}: then false, `));
      expect(counts.reduce((sum, [, count]) => sum + count, 0), `${type} ${JSON.stringify(tally)}`).toBe(100);
      // When the area returns while it is still unloading, Bedrock sometimes leaves a part of it unloaded (36 to 40 of 100).
      const back = Number(Object.keys(tally).map(key => new RegExp(`^round ${round}: back (\\d+),`).exec(key)?.[1]).find(Boolean));
      if (round < 2) expect(back, `${type} ${JSON.stringify(tally)}`).toBe(100);
      expect(tally[`round ${round}: back ${back}, scores ${back}`], `${type} ${JSON.stringify(tally)}`).toBe(1);
    }
    expect(of("dimension")).toHaveLength(9);
    for (const row of of("dimension")) expect(row, `${row.type} ${row.way} ${JSON.stringify({ arrival: row.arrival, gone: row.gone })}`).toMatchObject(
      // The event has the new location in the old dimension.
      { arrival: { loaded: true, block: "minecraft:air" }, gone: [], now: { event: true, loadedThen: row.way !== "far", at: `minecraft:overworld ${row.way === "far" ? "616 616" : "8 8"}`, found: true }, found: true });
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 300_000);
