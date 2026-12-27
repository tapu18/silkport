// 同じ tick の中で自分を N 回呼ぶ関数（#1771）を BDS で動かし、呼び出しの tick の時間と、部分ごとの内訳を出す。
// node packages/bridge/src/rewind-burst/measure.ts <N,N,…> [--ride] [--lines]
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { TickLines } from "../probe-contract.ts";
import { runRepresentativeMap } from "../representative-map/run.ts";
import { acquireServerTestLock } from "../server-test-lock.ts";
import { rewindBurstMap } from "./rewind-burst.ts";

function sums(sections: TickLines[], keyOf: (line: string, part: string) => string): Record<string, [ms: number, calls: number]> {
  const total: Record<string, [number, number]> = {};
  for (const [key, [ms, calls]] of sections.flatMap((lines) => Object.entries(lines))) {
    const space = key.indexOf(" "), entry = total[keyOf(key.slice(0, space), key.slice(space + 1))] ??= [0, 0];
    entry[0] += ms; entry[1] += calls;
  }
  return Object.fromEntries(Object.entries(total).sort(([, [a]], [, [b]]) => b - a).slice(0, 25));
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { lines: { type: "boolean" }, ride: { type: "boolean", default: false } } });
const temporary = mkdtempSync(join(tmpdir(), "je2be-rewind-burst-"));
const output = join(temporary, "out");
const release = await acquireServerTestLock();
try {
  const result = await runRepresentativeMap(rewindBurstMap(positionals[0]!.split(",").map(Number), values.ride), output, values.lines ? { lines: 500 } : {});
  const section = result.sections[0]!;
  if (!("checkpoints" in section)) throw new Error(JSON.stringify(section));
  // [runTick, 保存, 命令, 分岐, 最大の分岐]
  console.log(JSON.stringify({ status: section.status, heavy: section.tickSamples.filter(([, , , instructions]) => instructions > 500).map(([, ...cost]) => cost.join(" ")) }));
  if (values.lines) for (const table of [sums(section.tickLines, (_, part) => part), sums(section.tickLines, line => line)]) {
    for (const [key, [ms, calls]] of Object.entries(table)) console.log(`${String(ms).padStart(6)} ms ${String(calls).padStart(6)}  ${key}`);
    console.log();
  }
  for (const { id, comparison } of section.checkpoints) for (const diff of comparison.diffs.slice(0, 60)) console.log(id, JSON.stringify(diff));
} finally {
  release();
  try { for (const line of readFileSync(join(output, "bedrock.log"), "utf8").split("\n")) if (/tick stopped|slow tick|unsupported|ERROR/.test(line)) console.log(line.slice(0, 400)); } catch { /* Java failed first */ }
  rmSync(temporary, { recursive: true, force: true });
}
