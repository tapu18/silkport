// #1932: the world that shows the speed of a device measures and shows its values, with stable APIs only.
// The times themselves are not expected values. JE2BE_RECORD=1 adds a run to results.json.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { createSimulatedPlayerPack } from "../../packages/bridge/src/simulated-player.ts";
import { otherCores, otherCpu, sampleCpu } from "../../tools/other-cpu.ts";
import { buildWorld } from "./world.ts";

interface Row { done: boolean; error?: string; shown: string; players: number; tickMs: number; jsMs: number; tps: number; windows: number[]; per100: Record<string, number>; sums: { warmup: number[]; windows: number[][] } }
const labels = { list: "エンティティの列挙", entity: "ID で引いて位置を読む", teleport: "テレポート", property: "動的プロパティの読み書き", block: "ブロックの読み取り", score: "スコアの読み書き", command: "runCommand", js: "JS の計算" };
const contentErrors = (log: readonly string[]) => log.filter(line => /^\[[^\]]+ (ERROR|WARN)\]\s+\[[^\]]+\]/.test(line) || /^\[[^\]]+\]\s*\[(error|warning)\]/i.test(line));

let work: string, world: string;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "je2be-speed-test-"));
  world = join(work, "world");
  await buildWorld(join(work, "speed.mcworld"));
  execFileSync("python3", ["-I", "-c", "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", join(work, "speed.mcworld"), world]);
});
afterAll(() => rmSync(work, {recursive: true, force: true}));

async function measured(bds: BedrockServer, players: number): Promise<void> {
  const before = sampleCpu([process.pid, bds.pid]);
  await bds.waitForLog(line => line.includes("DEVICE_SPEED {"), 120_000, "values");
  const other = otherCpu(before, sampleCpu([process.pid, bds.pid]));
  const [row] = jsonLines<Row>(bds.log, "DEVICE_SPEED") as [Row];
  // The raw line tells which value was 0, and stays in the CI log of a passing run too (#2149).
  const raw = JSON.stringify(row);
  console.log(`DEVICE_SPEED ${raw}`);
  expect(row.error).toBeUndefined();
  expect(row).toMatchObject({done: true, players});
  expect(row.windows).toHaveLength(3);
  expect(row.shown).toBe(`§a計測 終わり\n① 1 tick の仕事 ${row.tickMs} ms\n② うち JS の計算 ${row.jsMs.toFixed(1)} ms\n③ 速さ ${row.tps.toFixed(1)} TPS`);
  for (const value of [row.tickMs, row.jsMs, row.tps, ...Object.values(row.per100)]) expect(value, raw).toBeGreaterThan(0);
  expect(Object.keys(row.per100)).toEqual(Object.keys(labels));
  // The sidebar holds the same values.
  for (const [key, label] of Object.entries(labels)) {
    const value = row.per100[key]!;
    expect((await bds.exec(`scoreboard players test "${label}" device_speed ${value} ${value}`)).result?.successCount, label).toBe(1);
  }
  if (process.env.JE2BE_RECORD === "1") {
    const file = new URL("./results.json", import.meta.url), runs = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as object[] : [];
    const {done, shown, sums, ...values} = row;
    runs.push({...values, tps: Number(values.tps.toFixed(1)), otherCores: other && Number(otherCores(other).toFixed(2))});
    writeFileSync(file, `[\n${runs.map(run => JSON.stringify(run)).join(",\n")}\n]\n`);
  }
}

it("measures without a player when asked", async () => {
  const bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 15, 15]});
  try {
    bds.console("scriptevent device_speed:start");
    await measured(bds, 0);
    expect(contentErrors(bds.log)).toEqual([]);
  } finally { await bds.stop(); }
});

it("starts by itself when a player is there, and shows the values to the player", async () => {
  const pack = createSimulatedPlayerPack(["SpeedBot"], true);
  try {
    const bds = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, behaviorPacks: [pack], tickingArea: [0, 0, 15, 15]});
    try { await measured(bds, 1); } finally { await bds.stop(); }
  } finally { rmSync(pack, {recursive: true, force: true}); }
});
