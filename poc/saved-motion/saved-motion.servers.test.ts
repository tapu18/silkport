import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer } from "@je2be/bridge";
import { jsonLines } from "../../packages/bridge/src/poc-kit.ts";

const here = dirname(fileURLToPath(import.meta.url));
type Vector = [number, number, number];
type Row = {name: string; delay: number; pos: Vector; motion: Vector};
const delays = [0, 1, 2, 5, 10, 20, 40];
const motion: Vector = [0.25, 0.5, -0.125];
/** Set `JE2BE_MOTION_RESULTS` to a directory to record the rows. */
const record = (name: string, rows: unknown) => {
  if (process.env.JE2BE_MOTION_RESULTS) writeFileSync(join(process.env.JE2BE_MOTION_RESULTS, name), JSON.stringify(rows, null, 2) + "\n");
};
const of = (rows: Row[], name: string) => rows.filter(row => row.name === name);

it("Java keeps the Motion of an entity that does not move, and leaves it in place", async () => {
  const java = await JavaServer.start();
  const rows: Row[] = [];
  try {
    const gameTime = async () => Number(/(\d+) tick/.exec(await java.exec("time query gametime"))![1]);
    const step = async (ticks: number) => {
      const target = await gameTime() + ticks;
      await java.exec(`tick step ${ticks}`);
      await expect.poll(gameTime, {timeout: 10_000, interval: 20}).toBe(target);
    };
    const read = async (name: string, path: string) =>
      /entity data: \[(.*)\]$/.exec(await java.exec(`data get entity @e[tag=${name},limit=1] ${path}`))![1]!.split(", ").map(value => parseFloat(value)) as Vector;
    await java.exec("tick freeze");
    const cases = {
      no_gravity: ["armor_stand", "NoGravity:1b,"], marker: ["armor_stand", "Marker:1b,"], gravity: ["armor_stand", ""],
      no_ai: ["pig", "NoAI:1b,"], pig_no_gravity: ["pig", "NoGravity:1b,"],
    };
    let x = 4.5;
    for (const [name, [type, flags]] of Object.entries(cases)) {
      expect(await java.exec(`summon ${type} ${x} -40 8.5 {Tags:["${name}"],${flags}Motion:[${motion.map(value => value + "d")}]}`)).toContain("Summoned");
      x += 4;
    }
    let at = 0;
    for (const delay of delays) {
      if (delay > at) await step(delay - at);
      at = delay;
      for (const name of Object.keys(cases)) rows.push({name, delay, pos: await read(name, "Pos"), motion: await read(name, "Motion")});
    }
    record("results.java.json", rows);
    for (const name of ["no_gravity", "marker", "no_ai"]) for (const row of of(rows, name)) {
      expect(row, name).toMatchObject({pos: of(rows, name)[0]!.pos, motion});
    }
    for (const name of ["gravity", "pig_no_gravity"]) expect(of(rows, name)[1]!.pos[1], name).toBe(-39.5);
    // A stand that landed keeps the pull of one tick.
    expect(of(rows, "gravity").at(-1)!.motion).toEqual([0, expect.closeTo(-0.0784, 6), 0]);
  } finally { await java.stop(); }
});

it("Bedrock moves a stand without gravity when it gets the same speed", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-motion-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    cpSync(join(here, "../../packages/runtime-host/pack/entities/armor_stand.json"), join(pack, "entities/armor_stand.json"));
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server"]});
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 31, 31]});
    try {
      await expect.poll(async () => (await bds.request("loaded", {pos: [16, 100, 16]})).result, {timeout: 20_000}).toBe(true);
      bds.console("scriptevent probe:motion");
      await bds.waitForLog(line => /MOTION_(DONE|ERROR)/.test(line), 30_000, "saved motion");
      expect(bds.log.filter(line => line.includes("MOTION_ERROR"))).toEqual([]);
      const rows = jsonLines<Row>(bds.log, "MOTION_ROW");
      record("results.bedrock.json", rows);
      expect(of(rows, "still").map(row => row.pos)).toEqual(delays.map(() => [24.5, 100, 16.5]));
      const moved = of(rows, "no_gravity"), last = moved.at(-1)!;
      expect(last.pos[0] - moved[0]!.pos[0]).toBeGreaterThan(1);
      expect(last.pos[1] - moved[0]!.pos[1]).toBeGreaterThan(1);
      expect(last.motion[0]).toBeLessThan(motion[0] / 2);
    } finally { await bds.stop(); }
  } finally { rmSync(pack, {recursive: true, force: true}); }
});
