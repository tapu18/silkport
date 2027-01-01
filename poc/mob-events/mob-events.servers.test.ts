// #1017: which Bedrock settings stop patrols, wandering traders and trial spawners, and how a Nether portal takes a player.
// JE2BE_MOB_EVENTS_RECORD=1 rewrites results.json.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BedrockServer, jsonLines, paths, waitForLog } from "@je2be/bridge";
import { editBlockEntities, readWorldRecord, stopMobEvents, writeWorldRecord } from "@je2be/converter";
import { nbt, readBedrockLevelDat } from "@je2be/core";

const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.json");
const results = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
type Row = Record<string, unknown> & { error?: string };
let work: string, pack: string, base: string;

function check(name: string, value: unknown): void {
  if (process.env.JE2BE_MOB_EVENTS_RECORD) {
    results[name] = value;
    writeFileSync(file, JSON.stringify(results, null, 2) + "\n");
  }
  expect(value).toEqual(results[name]);
}

async function probe(bds: BedrockServer, name: string, step: string): Promise<Row> {
  const from = bds.log.length;
  bds.console(`scriptevent probe:run ${step}`);
  await waitForLog(bds.log, line => line.includes("MOB_EVENTS {"), 90_000, from);
  const row = jsonLines<Row>(bds.log, "MOB_EVENTS", from)[0]!;
  console.log(name, JSON.stringify(row));
  expect(row.error).toBeUndefined();
  return row;
}

/** All villagers of the base world are there. `deaths` tells what killed the others. */
const village = { villagers: 3, deaths: [] };

/** Run probe steps, or console commands after "/", in a copy of the base world, which starts with doMobSpawning = false. */
async function measure(name: string, prepare: (db: string) => void, steps: string[]): Promise<Row[]> {
  const world = join(work, name);
  cpSync(base, world, { recursive: true });
  prepare(join(world, "db"));
  const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, world, tickingArea });
  const rows: Row[] = [];
  try {
    for (const step of ["join", ...steps]) {
      if (step.startsWith("/")) { expect(await bds.exec(step.slice(1)), step).toMatchObject({ ok: true, result: { successCount: 1 } }); continue; }
      const row = await probe(bds, name, step);
      if (step === "join") expect(row, "the village of the base world").toMatchObject(village); else rows.push(row);
    }
  } finally { await bds.stop(); }
  return rows;
}

// The ticking area is saved with the base world, so every start uses the same one.
const tickingArea: [number, number, number, number] = [-48, -48, 111, 111];
const spawners = { plain: [8, 8], outOfRange: [56, 8] } as const;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "je2be-mob-events-"));
  pack = join(work, "pack");
  base = join(work, "base");
  cpSync(join(here, "pack"), pack, { recursive: true });
  await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"] });
  // The template has no database before a server has opened it.
  const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, tickingArea });
  try {
    // The patrols of the pack come every few seconds, and shoot villagers while the village forms (#2129).
    for (const command of ["gamerule domobspawning false", "kill @e[type=!player]"]) await bds.exec(command);
    await probe(bds, "base", "join");
    expect(await probe(bds, "base", "village 300"), "the village of the base world").toMatchObject(village);
    for (const [x, z] of Object.values(spawners)) expect((await bds.exec(`setblock ${x} -60 ${z} trial_spawner`)).result?.successCount).toBe(1);
  } finally { await bds.stop(); }
  cpSync(join(paths.bedrockServer, "worlds/je2be-test"), base, { recursive: true });
});
afterAll(() => { rmSync(work, { recursive: true, force: true }); });

// pack/spawn_rules/pillager.json is the vanilla patrol rule without its waits (100 minutes of world age, then 20% every 10 minutes).
// Bedrock looks for a trader once a day, at `nextWTSpawnCheckTick`, and one look can fail even in a village. Here it is due after the player
// joined, and the control tries again in a new copy of the world. Bedrock moves the time on when it has looked, whether a trader came or not.
it.each([
  { name: "patrols off", events: ["minecraft:pillager_patrols_event"], steps: ["/gamerule domobspawning true"], tries: 8 },
  { name: "traders off", events: ["minecraft:wandering_trader_event"], steps: ["/gamerule domobspawning true"], tries: 1 },
  { name: "doMobSpawning = false", events: [], steps: ["/gamerule domobspawning false"], tries: 1 },
])("spawns patrols and traders: $name", async ({ name, events, steps, tries }) => {
  const now = readBedrockLevelDat(readFileSync(join(base, "level.dat"))).root.tag.value.get("currentTick")!.value as bigint, due = now + 80n;
  let result: Record<string, unknown> = {};
  for (let i = 1; i <= tries && !result.trader; i++) {
    const [trader, patrol] = await measure(`${name.replace(/\W+/g, "-")}-${i}`, db => {
      writeWorldRecord(db, "schedulerWT", nbt.compound({ daysSinceLastWTSpawn: nbt.int(100), isSpawningWT: nbt.byte(0), nextWTSpawnCheckTick: nbt.long(due) }));
      if (events.length) stopMobEvents(db, events);
    }, [...steps, "trader 120", "patrol 240"]);
    const looked = readWorldRecord(join(paths.bedrockServer, "worlds/je2be-test/db"), "schedulerWT")!.value.get("nextWTSpawnCheckTick")!.value !== due;
    result = { traderLooked: looked, trader: trader!.spawned, patrol: patrol!.spawned };
  }
  check(name, result);
});

it("runs trial spawners by doMobSpawning and the player range", async () => {
  // As `place structure trial_chambers` saves them.
  const fill = (db: string) => expect(editBlockEntities(db, Object.entries(spawners).map(([name, [x, z]]) => ({
    dimension: "minecraft:overworld", pos: [x, -60, z] as [number, number, number], id: "TrialSpawner",
    apply: be => {
      be.value.set("normal_config", nbt.string("minecraft:trial_chamber/small_melee/cave_spider/normal"));
      be.value.set("spawn_data", nbt.compound({ TypeId: nbt.string("minecraft:cave_spider"), Weight: nbt.int(1) }));
      be.value.set("required_player_range", nbt.int(name === "plain" ? 14 : 0));
    },
  })))).toEqual([]);
  const near = (name: keyof typeof spawners) => `near ${spawners[name].join(" ")} 160`;
  // Two worlds: a spawner that has seen the player while doMobSpawning = false spawns as soon as it is true, even if the player then leaves (#2129).
  const rows = [
    ...await measure("trial-off", fill, ["/gamerule domobspawning false", near("plain")]),
    ...await measure("trial-on", fill, ["/gamerule domobspawning true", near("outOfRange"), near("plain")]),
  ];
  for (const row of rows) expect(row.block).toBe("minecraft:trial_spawner");
  const [off, outOfRange, on] = rows.map(row => (row.spiders as number) > 0);
  check("trial spawner", { "doMobSpawning = false": off, "doMobSpawning = true": on, "required_player_range = 0": outOfRange });
});

it("takes a player through a Nether portal, and not again after an undo", async () => {
  const rows = await measure("portal", () => {}, ["portal survival", "portal creative"]);
  // The events are only logged: the one of the portal does not always come, and it looks like the one of a teleport out of a portal.
  check("nether portal", rows.map(({ mode, ticks, reached, again }) => ({ mode, ticks, reached, again })));
});
