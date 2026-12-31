import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths } from "@je2be/bridge";
import type { Datapacks } from "@je2be/core/host";
import { writeInitPack } from "../../packages/converter/src/init-pack-writer.ts";
import { linesPerFunction, syntheticDatapacks } from "../datapack-load-cost/fixture.ts";
import { captureDiagnostics, driver, line } from "./fixture.ts";

const MARK = "FUNCTION_MEMORY ";
const recording = process.env.JE2BE_FUNCTION_MEMORY_OUTPUT;
const sizes = (process.env.JE2BE_FUNCTION_MEMORY_LINES ?? "40000").split(",").map(Number);
const rounds = Number(process.env.JE2BE_FUNCTION_MEMORY_ROUNDS ?? 1);
/** For recording: `keep` never drops what was decoded, as before #1987; `closures` and `skips` switch these off. */
const without = (process.env.JE2BE_FUNCTION_MEMORY_WITHOUT ?? "").split(",").filter(Boolean);
/** For recording: characters that may stay decoded, to drop and decode more often. */
const limit = Number(process.env.JE2BE_FUNCTION_MEMORY_LIMIT ?? 0);

// Tells how far the calls are, and when all functions were called.
const probe = `
import { probeHooks, session } from "./main.js";
import { world, system } from "@minecraft/server";
const without = ${JSON.stringify(without)};
for (const part of ["closures", "skips"]) if (without.includes(part)) probeHooks[part] = false;
let last = Date.now(), slowest = 0, functions, trims = 0, dropped = 0, trimMs = 0;
const run = system.runInterval(() => {
  const now = Date.now(), objective = world.scoreboard.getObjective("bench");
  slowest = Math.max(slowest, now - last); last = now;
  if (!functions && session) {
    functions = session.state.functions;
    if (without.includes("keep")) functions.limit = Infinity;
    if (${limit}) functions.limit = ${limit};
    const trim = functions.trim.bind(functions);
    functions.trim = () => { const start = Date.now(), all = trim(); if (all.length) { trims++; dropped += all.length; trimMs = Math.max(trimMs, Date.now() - start); } return all; };
  }
  const score = holder => { try { return objective?.getScore(holder); } catch { return undefined; } };
  const ticks = score("#ticks"), next = score("#next"), round = score("#round");
  if (ticks === undefined) return;
  const done = round >= ${rounds};
  if (done || ticks % 50 === 0) { console.warn(${JSON.stringify(MARK)} + JSON.stringify({done, tick: system.currentTick, ticks, next, round, slowest, trims, dropped, trimMs})); slowest = 0; }
  if (done) system.clearRun(run);
}, 1);
`;
interface Progress { done: boolean; tick: number; ticks: number; next: number; round: number; slowest: number; trims: number; dropped: number; trimMs: number }

async function measure(lines: number) {
  const root = mkdtempSync(join(tmpdir(), "je2be-function-memory-"));
  try {
    const perFunction = linesPerFunction(lines), count = Math.ceil(lines / perFunction);
    const {converted} = await syntheticDatapacks(root, lines, {line, extra: driver(count, rounds)});
    expect(converted.report.diagnostics).toEqual([]);
    const datapacks: Datapacks = {schemaVersion: 1, packs: converted.packs};
    const characters = Object.values(converted.packs[0]!.functions).flat().reduce((sum, text) => sum + text.length, 0);
    const world = join(root, "world"), pack = join(world, "behavior_packs", "je2be_init"), manifestPath = join(pack, "manifest.json");
    writeInitPack(world, {objectives: [{objective: "bench", scores: []}], datapacks, nativeCommands: converted.nativeCommands});
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules.find((module: {type: string}) => module.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    writeFileSync(join(pack, "scripts/probe.js"), probe);
    let bds: BedrockServer | undefined, error: string | undefined;
    const diagnostics = captureDiagnostics();
    try {
      try {
        bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: false});
        await bds.waitForLog(text => text.includes(`${MARK}{"done":true`) || /initialization failed|tick stopped/.test(text), 600_000, "all functions called");
        // Another few diagnostics after the last call.
        await new Promise(resolve => setTimeout(resolve, 2000));
      } catch (e) { error = String(e).slice(0, 300); }
      finally { await bds?.stop().catch((e: unknown) => { error ??= String(e).slice(0, 300); }); }
      const log = bds ? [...bds.log] : readFileSync(join(paths.servers, "bedrock-last.log"), "utf8").split("\n");
      const progress = log.filter(text => text.includes(MARK)).map(text => JSON.parse(text.slice(text.indexOf(MARK) + MARK.length)) as Progress);
      const memory = diagnostics.read(), end = progress.at(-1);
      return {
        lines, functions: count, characters, rounds, without, limit, error, done: !!end?.done, calledLines: end && (end.round * count + end.next) * perFunction, trims: end?.trims, dropped: end?.dropped, trimMs: end?.trimMs,
        slowestTickMs: Math.max(...progress.map(({slowest}) => slowest)), startMb: memory[0]?.malloc, peakMb: Math.max(...memory.map(({malloc}) => malloc)), endMb: memory.at(-1)?.malloc, endUsedMb: memory.at(-1)?.used,
        progress, memory: memory.filter((_, i) => i % 4 === 0 || i === memory.length - 1),
        warnings: log.filter(text => /watchdog|memory|out of|\bERROR\]|\[je2be\]/i.test(text) && !text.includes(MARK)).map(text => text.slice(0, 300)).slice(0, 40),
      };
    } finally { diagnostics.restore(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
}

it("calls every function of a pack once without closing BDS for its script memory", async () => {
  const records: Awaited<ReturnType<typeof measure>>[] = [];
  for (const lines of sizes) {
    const record = await measure(lines);
    records.push(record);
    console.log(JSON.stringify({...record, progress: undefined, memory: undefined}));
    if (recording) writeFileSync(recording, JSON.stringify({date: new Date().toISOString(), revision: execFileSync("git", ["rev-parse", "HEAD"], {encoding: "utf8"}).trim(), sizes: records}, null, 1) + "\n");
  }
  if (recording) return;
  for (const record of records) {
    expect(record.error).toBeUndefined();
    expect(record.done).toBe(true);
    // BDS closes at 250 MB.
    expect(record.peakMb).toBeLessThan(230);
    expect(record.warnings.filter(text => /\bERROR\]|initialization failed|tick stopped|out of memory/i.test(text))).toEqual([]);
  }
}, 1_800_000);
