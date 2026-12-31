// #2022: 落下アイテムがまとまる条件を BDS で測る。JE2BE_ITEM_MERGE_RESULTS に出力先を渡すと結果を書き出す。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer } from "@je2be/bridge";
import { jsonLines } from "../../packages/bridge/src/poc-kit.ts";
import type { Operation } from "./probe.ts";

const here = dirname(fileURLToPath(import.meta.url));

it("merges dropped items by distance and stack only", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-item-merge-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 63, 63]});
    const results: Record<string, unknown> = {};
    try {
      for (const op of ["pairs", "pickup"] satisfies Operation[]) {
        bds.console(`scriptevent probe:merge ${op}`);
        await bds.waitForLog(line => line.includes(`ITEM_MERGE {"op":"${op}"`), 60_000, op);
        const reply = jsonLines<{op: string; result?: unknown; error?: string}>(bds.log, "ITEM_MERGE").find(row => row.op === op)!;
        if (reply.error) throw Error(`${op}: ${reply.error}`);
        results[op] = reply.result;
      }
    } finally {
      const output = process.env.JE2BE_ITEM_MERGE_RESULTS;
      if (output) writeFileSync(output, JSON.stringify(results, null, 2) + "\n");
      await bds.stop();
    }
    expect(results).toEqual(JSON.parse(readFileSync(join(here, "results.json"), "utf8")));
  } finally { rmSync(pack, {recursive: true, force: true}); }
});
