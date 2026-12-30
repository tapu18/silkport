import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer } from "@je2be/bridge";
import { jsonLines } from "../../packages/bridge/src/poc-kit.ts";

const here = dirname(fileURLToPath(import.meta.url));
type Row = { variant: string; cause: string; ticks?: number; result: unknown; health: unknown; events: string[] };

it("measures what breaks an armor stand whose component group refuses damage", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-stand-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server", "@minecraft/server-gametest"] });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 63, 63] });
    try {
      await expect.poll(async () => (await bds.request("loaded", { pos: [60, -60, 60] })).result, { timeout: 10_000 }).toBe(true);
      bds.console("scriptevent probe:stand");
      await bds.waitForLog(line => line.includes("STAND_DONE") || line.includes("STAND_ERROR"), 90_000, "stand probe");
      const rows = jsonLines<Row>(bds.log, "STAND_ROW");
      if (process.env.JE2BE_RECORD) writeFileSync(join(here, "results.json"), "[\n" + rows.map(row => JSON.stringify(row)).join(",\n") + "\n]\n");
      expect(bds.log.filter(line => line.includes("STAND_ERROR"))).toEqual([]);
      const left = (cause: string, variant: string) => rows.filter(row => row.cause === cause && row.variant === variant && row.ticks !== 5).map(row => row.health === "removed" ? "removed" : row.health === 6 ? "unhurt" : "hurt");
      // The groups stop the damage that reaches the health, and arrows by reflecting them...
      for (const cause of ["fire", "lava", "wither_rose"]) {
        expect(left(cause, "plain"), cause).not.toEqual(["unhurt"]);
        for (const variant of ["sensor", "both", "reflect"]) expect(left(cause, variant), `${cause} ${variant}`).toEqual(["unhurt"]);
      }
      expect(left("arrow", "both")).toEqual(["removed"]);
      expect(left("arrow", "reflect")).toEqual(["unhurt"]);
      // ...but not an explosion or two hits of players in survival, which an invulnerable stand survives in Java.
      for (const variant of ["plain", "sensor", "both", "removed", "reflect"]) {
        expect(left("explosion", variant), variant).toEqual(["removed"]);
        expect(left("attack_Survival", variant), variant).toEqual(["removed", "removed", "removed"]);
        expect(left("attack_Adventure", variant), variant).toEqual(["unhurt", "unhurt", "unhurt"]);
        expect(left("attack_Creative", variant), variant).toEqual(["removed", "removed", "removed"]);
      }
    } finally { await bds.stop(); }
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 180_000);

it("records what breaks an invulnerable armor stand in Java", async () => {
  const java = await JavaServer.startCarpet(), pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const rows: Record<string, string> = {};
  try {
    for (const command of ["forceload add 0 0 63 63", "gamerule spawn_mobs false", "fill 0 -61 0 63 -61 63 obsidian"]) await java.exec(command);
    const variants = { plain: "", invulnerable: ",Invulnerable:1b" };
    const actions: Record<string, (x: number, z: number, tag: string) => string[]> = {
      fire: (x, z) => [`setblock ${x} -60 ${z} fire`],
      lava: (x, z) => [`setblock ${x} -60 ${z} lava`],
      explosion: (x, z) => [`summon creeper ${x + 1.5} -60 ${z}.5 {ExplosionRadius:2b,Fuse:0s,ignited:1b}`],
      wither_rose: (x, z) => [`setblock ${x} -61 ${z} soul_sand`, `setblock ${x} -60 ${z} wither_rose`],
      arrow: (x, z) => [`summon arrow ${x}.5 -57 ${z}.5 {Motion:[0.0,-2.0,0.0]}`],
      void: (x, z, tag) => [`tp @e[tag=${tag}] ${x} -140 ${z}`],
      out_of_world: (_x, _z, tag) => [`damage @e[tag=${tag},limit=1] 100 out_of_world`],
      kill: (_x, _z, tag) => [`kill @e[tag=${tag}]`],
    };
    const list = Object.keys(actions).flatMap((cause, i) => Object.entries(variants).map(([variant, nbt], j) => ({ cause, variant, nbt, x: 3 + i * 7, z: 3 + j * 14, tag: `${variant}_${cause}` })));
    for (const { x, z, nbt, tag } of list) await java.exec(`summon armor_stand ${x}.5 -60 ${z}.5 {Tags:["${tag}"]${nbt}}`);
    for (const { cause, x, z, tag } of list) for (const command of actions[cause]!(x, z, tag)) await java.exec(command);
    await java.waitGameTicks(200);
    const alive = async (tag: string) => /count|passed/i.test(await java.exec(`execute if entity @e[type=armor_stand,tag=${tag}]`)) ? "stays" : "removed";
    for (const { variant, cause, tag } of list) rows[`${variant}.${cause}`] = await alive(tag);
    const bot = "StandBot";
    await java.spawnFakePlayer(bot, [20.5, -60, 60.5]);
    for (const mode of ["survival", "adventure", "creative"]) for (const [variant, nbt] of Object.entries(variants)) {
      await java.exec(`gamemode ${mode} ${bot}`);
      await java.exec(`tp ${bot} 20.5 -60 60.5 0 15`);
      await java.exec(`summon armor_stand 20.5 -60 62.5 {Tags:["hit"]${nbt}}`);
      await pause(300);
      for (let i = 0; i < 3; i++) { await java.exec(`player ${bot} attack once`); await pause(100); }
      await pause(200);
      rows[`${variant}.attack_${mode}`] = await alive("hit");
      await java.exec("kill @e[type=!player]");
    }
    if (process.env.JE2BE_RECORD) writeFileSync(join(here, "results.java.json"), JSON.stringify(rows, null, 2) + "\n");
    const left = (variant: string) => Object.keys(rows).filter(key => key.startsWith(variant + ".") && rows[key] === "stays").map(key => key.slice(variant.length + 1));
    expect(left("plain")).not.toContain("explosion");
    expect(left("plain")).not.toContain("attack_survival");
    expect(left("invulnerable")).toEqual(["fire", "lava", "explosion", "wither_rose", "arrow", "attack_survival", "attack_adventure"]);
  } finally { await java.stop(); }
}, 180_000);
