// #2079: how fast and how far dispensers shoot in Java and in Bedrock. JE2BE_RECORD=1 writes results.json.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer } from "@je2be/bridge";
import { jsonLines } from "../../packages/bridge/src/poc-kit.ts";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../packages/bridge/src/scenario/java-version.ts";
import { floor, period, rounds, sites, summarize, wall, type Flight, type Summary, type Vec } from "./shots.ts";

const { java: { version: fixedJavaVersion } } = JSON.parse(readFileSync(new URL("../../tools/servers.json", import.meta.url), "utf8")) as { java: { version: string } };
const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.json");
type Results = Record<string, Record<string, Summary>>;
const read = (): Results => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Results : {};
/** Shots vary at random, so a run is compared with the record by its means. */
function check(edition: string, flights: Flight[]): void {
  const found = summarize(flights);
  if (process.env.JE2BE_SHOTS_OUT) writeFileSync(`${process.env.JE2BE_SHOTS_OUT}-${edition.replace(" ", "-")}.json`, JSON.stringify(flights));
  if (process.env.JE2BE_RECORD) {
    const all = {...read(), [edition]: found};
    writeFileSync(file, `{\n${Object.entries(all).map(([name, rows]) => `${JSON.stringify(name)}: {\n${Object.entries(rows).map(([key, row]) => `${JSON.stringify(key)}: ${JSON.stringify(row)}`).join(",\n")}\n}`).join(",\n")}\n}\n`);
  }
  const recorded = read()[edition]!;
  expect(Object.keys(found)).toEqual(Object.keys(recorded));
  for (const [key, row] of Object.entries(recorded)) {
    expect(found[key]!.shots, key).toBe(row.shots);
    expect(Math.abs(found[key]!.speed.mean - row.speed.mean), `${key} speed`).toBeLessThan(Math.max(0.05, row.speed.sd * 1.5));
    if (row.reach) expect(Math.abs(found[key]!.reach!.mean - row.reach.mean), `${key} reach`).toBeLessThan(Math.max(1, row.reach.sd * 1.5));
  }
}

it.each(["1.20.4", fixedJavaVersion])("measures the shots of Java %s", async version => {
  const old = version === "1.20.4", runtime = old ? await scenarioJavaVersion({version}) : undefined;
  const shooting = sites.filter(({item}) => !(old && item === "wind_charge"));
  const power = (block: string) => shooting.map(({at: [x, y, z]}) => `setblock ${x - 1} ${y} ${z} ${block}`);
  const pack = {
    functions: {
      "probe:tick": [
        "execute unless score on p matches 1 run return 0",
        // Entities move after the functions of a tick, so this reads the end of the tick before.
        "execute as @e[type=!player,type=!item,type=!chicken,type=!experience_orb,type=!area_effect_cloud,tag=!landed] run function probe:note",
        "scoreboard players add t p 1",
        "execute if score t p matches 1 run function probe:on",
        "execute if score t p matches 11 run function probe:off",
        `execute if score t p matches ${period}.. run function probe:next`,
      ],
      "probe:note": [
        "data modify storage probe:shots log append value {}",
        "data modify storage probe:shots log[-1].id set from entity @s UUID",
        "data modify storage probe:shots log[-1].at set from entity @s Pos",
        "execute if entity @s[nbt={inGround:1b}] run tag @s add landed",
      ],
      "probe:on": power("redstone_block"),
      "probe:off": power("air"),
      "probe:next": ["kill @e[type=!player]", "scoreboard players set t p 0", "scoreboard players add round p 1", `execute if score round p matches ${rounds}.. run scoreboard players set on p 0`],
    },
    functionTags: {"minecraft:tick": {values: ["probe:tick"]}},
  };
  const java = await startScenarioJava(pack, runtime);
  let log: {id: number[]; at: Vec}[];
  try {
    await java.exec("scoreboard objectives add p dummy");
    for (const rule of ["doMobSpawning", "minecraft:spawn_mobs"]) await java.exec(`gamerule ${rule} false`);
    await java.exec("forceload add 0 0 63 63");
    await java.waitGameTicks(20);
    await loadScenarioDatapack(java, pack, [], runtime);
    expect(await java.exec(`fill ${wall} ${floor} 0 ${wall} ${floor + 12} 62 stone`)).toMatch(/filled/);
    for (const {item, facing, at} of shooting) {
      const stack = (slot: number) => `{Slot:${slot}b,id:"minecraft:${item}",${old ? "Count:1b" : "count:1"}}`;
      expect(await java.exec(`setblock ${at.join(" ")} dispenser[facing=${facing}]{Items:[${Array.from({length: 9}, (_, slot) => stack(slot)).join()}]}`)).toMatch(/Changed/);
    }
    await java.exec("tick rate 60");
    await java.exec("scoreboard players set on p 1");
    await expect.poll(async () => java.exec("scoreboard players get on p"), {timeout: 150_000, interval: 1000}).toMatch(/has 0/);
    ({log} = (await java.dump({storage: true})).storage!["probe:shots"] as {log: typeof log});
  } finally { await java.stop(); }
  const flights = new Map<string, Flight>();
  for (const {id, at} of log) {
    const key = id.join();
    if (!flights.has(key)) flights.set(key, {path: []});
    flights.get(key)!.path.push(at);
  }
  check(`Java ${version}`, [...flights.values()]);
}, 300_000);

it("measures the shots of Bedrock", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-shots-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server"]});
    const bds = await BedrockServer.start({behaviorPacks: [pack]});
    let flights: Flight[];
    try {
      bds.console("scriptevent probe:dispense run");
      const line = await bds.waitForLog(l => /SHOTS_(DONE|ERROR)/.test(l), 120_000, "shots");
      expect(line).toContain("SHOTS_DONE");
      flights = jsonLines<Flight & Record<string, unknown>>(bds.log, "SHOT");
    } finally { await bds.stop(); }
    check("Bedrock", flights);
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 240_000);
