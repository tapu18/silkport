// 記録した手を、関数が同じ tick の中で自分を 12・46・64 回呼んで戻すシナリオ（#1771）を、Java と変換後の BDS で突き合わせる。
// 正解データは JE2BE_RECORD=1 で記録し直す。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { runRepresentativeMap } from "../representative-map/run.ts";
import { rewindBurstMap } from "./rewind-burst.ts";

const counts = [12, 46, 64];

test.each([["alone", false], ["ride", true]] as const)("a function that calls itself up to 64 times in one tick matches Java (%s)", async (name, ride) => {
  const golden = new URL(`./rewind-burst-${name}.java.json`, import.meta.url);
  const temporary = mkdtempSync(join(tmpdir(), "je2be-rewind-burst-"));
  try {
    const output = join(temporary, "out");
    const result = await runRepresentativeMap(rewindBurstMap(counts, ride), output);
    const java = readFileSync(join(output, "java.json"), "utf8");
    if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, java);
    expect(JSON.parse(java)).toEqual(JSON.parse(readFileSync(golden, "utf8")));

    const section = result.sections[0]!;
    if (!("checkpoints" in section)) throw new Error(JSON.stringify(section));
    // 呼び出しの tick だけ命令が多い。止まった tick は記録に残らない。
    const heavy = section.tickSamples.filter(([, , , instructions]) => instructions >= 500);
    console.log(`rewind-burst ${name}: ${section.status} runTick ms ${JSON.stringify(heavy.map(([, run]) => run))}`);
    for (const { id, comparison } of section.checkpoints) {
      expect(comparison, `${id}\n${JSON.stringify(comparison.diffs, null, 2)}`).toMatchObject({ passed: true, completeMatch: true });
    }
    expect(heavy).toHaveLength(counts.length);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}, 600_000);
