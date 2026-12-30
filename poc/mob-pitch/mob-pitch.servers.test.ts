// #604: how `tp`'s pitch lasts on ordinary mobs with and without AI. JE2BE_MOB_PITCH_RECORD=<file prefix> writes the rows.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, jsonLines } from "@je2be/bridge";
import { delays, each, pen, penCommands, pitch, settle, types, yaw } from "./plan.ts";

const here = dirname(fileURLToPath(import.meta.url));
type Row = {type: string; condition: string; delay: number; pitch: number; yaw: number; moved?: number};
const record = (edition: string, rows: Row[]) => {
  const prefix = process.env.JE2BE_MOB_PITCH_RECORD;
  if (prefix) writeFileSync(`${prefix}.${edition}.json`, JSON.stringify(rows) + "\n");
};

it("reads the pitch of BDS mobs with AI, stopped, and set again every tick", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-mob-pitch-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server"]});
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 63, 63]});
    try {
      await bds.exec("gamerule domobspawning false");
      await expect.poll(async () => (await bds.exec("fill 0 89 0 63 89 63 stone")).result?.successCount, {timeout: 20_000}).toBe(1);
      for (const command of penCommands(types.length * 4 * each + each)) expect((await bds.exec(command)).result?.successCount, command).toBe(1);
      bds.console("scriptevent probe:mob_pitch start");
      await bds.waitForLog(line => /MOB_PITCH_(DONE|ERROR)/.test(line), 30_000, "mob pitch");
    } finally { await bds.stop(); }
    expect(bds.log.filter(line => line.includes("MOB_PITCH_ERROR"))).toEqual([]);
    const rows = jsonLines<Row>(bds.log, "MOB_PITCH");
    record("bedrock", rows);
    expect(rows).toHaveLength((types.length * 4 + 1) * each * delays.length);
    for (const row of rows) {
      if (row.delay === 0) expect(row.pitch, JSON.stringify(row)).toBeCloseTo(pitch);
      // Without any behavior the pitch goes back by 10 degrees a tick.
      else if (row.condition === "no_behavior") expect(row.pitch, JSON.stringify(row)).toBeCloseTo(Math.min(0, pitch + 10 * row.delay));
      // A behavior may turn the head faster at any tick, so only the slowest return is fixed, also for stopped mobs.
      else expect(row.pitch, JSON.stringify(row)).toBeGreaterThan(pitch + 10 * (row.condition.endsWith("held") ? 1 : Math.min(6, row.delay)) - 0.01);
    }
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 120_000);

it("reads the pitch of Java mobs with and without AI", async () => {
  const java = await JavaServer.start();
  const rows: Row[] = [];
  try {
    const gameTime = async () => Number(/^The game time is (\d+) tick\(s\)$/.exec(await java.exec("time query gametime"))![1]);
    const step = async (ticks: number) => {
      const target = await gameTime() + ticks;
      await java.exec(`tick step ${ticks}`);
      await expect.poll(gameTime, {timeout: 10_000, interval: 10}).toBe(target);
    };
    await java.exec("tick freeze");
    await java.exec("gamerule spawn_mobs false");
    const plan = types.flatMap(type => ["ai", "no_ai"].flatMap(condition => Array.from({length: each}, () => ({type, condition}))));
    expect(await java.exec("fill 0 89 0 63 89 63 stone")).toContain("Successfully filled");
    for (const command of penCommands(plan.length)) expect(await java.exec(command), command).toContain("Successfully filled");
    for (const [n, {type, condition}] of plan.entries()) {
      const {x, z} = pen(n);
      expect(await java.exec(`summon ${type} ${x}.0 90 ${z}.0 {Tags:["probe","${type}_${condition}"]${condition === "no_ai" ? ",NoAI:1b" : ""}}`)).toContain("Summoned");
    }
    await step(settle);
    expect(await java.exec(`execute as @e[tag=probe] at @s run tp @s ~ ~ ~ ${yaw} ${pitch}`)).toContain("Teleported");
    let now = 0;
    for (const delay of delays) {
      if (delay > now) await step(delay - now);
      now = delay;
      for (const type of types) for (const condition of ["ai", "no_ai"]) {
        const reply = await java.exec(`execute as @e[tag=${type}_${condition}] run data get entity @s Rotation`);
        const found = [...reply.matchAll(/\[(-?[\d.E-]+)f, (-?[\d.E-]+)f\]/g)];
        expect(found, reply).toHaveLength(each);
        for (const [, y, x] of found) rows.push({type, condition, delay, pitch: Number(x), yaw: Number(y)});
      }
    }
  } finally { await java.stop(); }
  record("java", rows);
  // With AI, a behavior may look up or down at any tick; docs/findings has what was seen.
  for (const row of rows.filter(row => row.condition === "no_ai" || row.delay === 0)) expect(row, JSON.stringify(row)).toMatchObject({pitch, yaw});
}, 120_000);
