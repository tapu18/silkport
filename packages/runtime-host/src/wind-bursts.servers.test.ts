import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, paths, rewriteResources } from "@je2be/bridge";
import { fixedJavaDataVersion, fixedJavaVersion, convertWorld, INIT_LOG_MARK } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../bridge/src/scenario/java-version.ts";
import { burstPush } from "../../core/src/features/entity/wind-burst.ts";
import { windBurstRules } from "../../core/src/command/version.ts";

// #1747: how far the burst of a wind charge throws dropped items. Each edition runs the same bursts three times. The first move of
// an item is the velocity that the burst gave it, from which follow the power of the burst and the share of the item it saw.
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${(JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}}).chunker.version}.jar`);
type Place = [x: number, y: number, z: number];
const versions = {"1.20.4": 3700, "1.20.6": 3839, "1.21.1": 3955, [fixedJavaVersion]: fixedJavaDataVersion} as Record<string, number>;
const ROUNDS = 3, WATCHED = 45;
const kinds = "stick diamond coal emerald apple bread string feather flint leather paper book brick bone sugar wheat egg clay_ball gold_ingot iron_ingot arrow bowl snowball gunpowder redstone quartz slime_ball blaze_rod ghast_tear nether_wart".split(" ");
const blocks = ["fill 0 -61 0 47 -61 127 obsidian"];
const items: Record<string, Place> = {}, winds: Record<string, {at: Place; motion: Place; breeze?: true}> = {};
const round = (n: number, digits = 3) => Number(n.toFixed(digits)) + 0;
// In front of a wall, 1.5 and 0.5 blocks above the floor.
for (const [name, y, z] of [["high", -58.5, 10.5], ["low", -59.5, 34.5]] as const) {
  blocks.push(`fill 18 -60 ${z - 0.5} 18 -57 ${z - 0.5} obsidian`);
  winds[name] = {at: [13, y, z], motion: [0.9, 0, 0]};
  for (const d of [1, 1.5, 2, 3, 5, 6.5, 8]) items[`${name}.${d}`] = [17.3, -60, z + d];
}
// Straight down on the floor. A step hides most of what is on it.
for (const [name, z] of [["floor", 58.5], ["breeze", 82.5], ["late", 106.5]] as const) {
  winds[name] = {at: [20.5, name === "late" ? -46 : -57, z], motion: [0, -0.5, 0], ...(name === "breeze" && {breeze: true})};
  for (const d of name === "late" ? [1.5] : [1.5, 2, 3, 5, 6.5, 8]) items[`${name}.${d}`] = [20.5, -60, z + d];
}
blocks.push("setblock 18 -60 58 obsidian");
items["floor.step"] = [18.5, -59, 58.5];
// Each burst flips a lever, which shows that it happened where no item moves.
const levers = Object.fromEntries(Object.entries(winds).map(([name, {at: [x, , z]}]) => [name, [name === "high" || name === "low" ? 17 : x - 0.5, -60, z - 1.5] as Place]));
for (const at of Object.values(levers)) blocks.push(`setblock ${at.join(" ")} lever[face=floor]`);
const late = (name: string) => name.startsWith("late.");
const stations = Object.keys(winds);

/** The places of an item, from before the burst on. */
type Track = Place[];
type Round = Record<string, Track>;
/** Null where the push is too small to tell the share. */
interface Seen { moved: number[]; first: number[]; share: (number | null)[] }
interface Summary { power: Record<string, number[]>; items: Record<string, Seen> }

/** Where a burst is by the rules of the version. */
function origin(name: string, version: string): Place {
  const wall = name === "high" || name === "low", {at: [x, y, z]} = winds[name]!;
  if (windBurstRules(versions[version]!)?.origin === "hit") return wall ? [17.75, y, z] : [x, -59.75, z];
  return wall ? [17.5, y, z] : [x, -60, z];
}
function summarize(rounds: Round[], version: string): Summary {
  const summary: Summary = {power: Object.fromEntries(stations.map(name => [name, []])), items: {}};
  for (const tracks of rounds) for (const station of stations) {
    if (!tracks[`${station}.1.5`]) continue;
    const from = origin(station, version), scale = station === "breeze" ? 1 : windBurstRules(versions[version]!)?.scale ?? 1, names = Object.keys(items).filter(name => name.startsWith(`${station}.`));
    const speed = (name: string) => {
      const track = tracks[name]!, step = track.findIndex(([x, , z], i) => i > 0 && Math.hypot(x - track[0]![0], z - track[0]![2]) > 1e-3);
      return step < 0 ? 0 : Math.hypot(track[step]![0] - track[0]![0], track[step]![2] - track[0]![2]);
    };
    const pushed = (name: string, power: number) => { const [x, , z] = burstPush(from, items[name]!, 0.2125, power, scale, 1); return Math.hypot(x, z); };
    // The burst sees all of the item 1.5 blocks away. The push grows with the power.
    let low = 0, high = 100;
    for (let i = 0; i < 60; i++) { const middle = (low + high) / 2; if (pushed(`${station}.1.5`, middle) < speed(`${station}.1.5`)) low = middle; else high = middle; }
    summary.power[station]!.push(speed(`${station}.1.5`) ? round(low, 2) : 0);
    for (const name of names) {
      const track = tracks[name]!, seen = summary.items[name] ??= {moved: [], first: [], share: []}, all = pushed(name, low);
      seen.moved.push(round(Math.hypot(track.at(-1)![0] - track[0]![0], track.at(-1)![2] - track[0]![2]), 2));
      seen.first.push(round(speed(name)));
      seen.share.push(all > 0.03 ? round(speed(name) / all, 2) : null);
    }
  }
  return summary;
}

async function runJava(version: string, input: string): Promise<{rounds: Round[]; java: string}> {
  const old = versions[version]! < 3837, runtime = version === fixedJavaVersion ? undefined : await scenarioJavaVersion({version, ...(versions[version]! < 3953 && {enabledPacks: ["update_1_21"]})});
  const summon = (name: string) => `summon item ${items[name]!.map(n => n.toFixed(2)).join(" ")} {Tags:["${name}"],PickupDelay:32767s,Item:{id:"minecraft:${kinds[Object.keys(items).indexOf(name) % kinds.length]}",${old ? "Count:1b" : "count:1"}}}`;
  const names = Object.keys(items), plain = {functions: {"probe:nothing": ["say nothing"]}};
  const pack = {functions: {
    "probe:place": names.filter(name => !late(name)).map(summon),
    "probe:late": names.filter(late).map(summon),
    "probe:fire": Object.entries(winds).map(([name, {at, motion, breeze}]) =>
      `summon ${breeze && !old ? "breeze_wind_charge" : "wind_charge"} ${at.map(n => n.toFixed(2)).join(" ")} {Tags:["${name}"],Motion:[${motion.map(n => `${n}d`).join(",")}]}`),
    "probe:tick": names.map(name => `execute as @e[tag=${name}] run data modify storage probe:s "${name}" append from entity @s Pos`),
  }, functionTags: {"minecraft:tick": {values: ["probe:tick"]}}};
  const java = await startScenarioJava(plain, runtime);
  try {
    for (const rule of ["doMobSpawning", "minecraft:spawn_mobs"]) await java.exec(`gamerule ${rule} false`);
    await java.exec("forceload add 0 0 47 127");
    await loadScenarioDatapack(java, plain, [], runtime);
    await java.exec("tick unfreeze");
    await java.waitGameTicks(5);
    for (const block of blocks) expect(await java.exec(block)).toMatch(/filled|Changed/);
    await java.dump({});
    cpSync(java.worldDirectory, input, {recursive: true});
    await loadScenarioDatapack(java, pack, [], runtime);
    const rounds: Round[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      await java.exec("kill @e[type=item]");
      await java.exec("function probe:place");
      await java.waitGameTicks(8);
      for (const name of names) await java.exec(`data remove storage probe:s "${name}"`);
      await java.exec("function probe:fire");
      await java.exec("function probe:late");
      await java.waitGameTicks(WATCHED + 15);
      const tracks: Round = {};
      for (const name of names) {
        const answer = await java.exec(`data get storage probe:s "${name}"`);
        tracks[name] = [...answer.matchAll(/\[(-?[\d.E-]+)d, (-?[\d.E-]+)d, (-?[\d.E-]+)d\]/g)].map(([, x, y, z]) => [Number(x), Number(y), Number(z)]);
        expect(tracks[name]!.length, name).toBeGreaterThan(WATCHED);
      }
      rounds.push(tracks);
    }
    for (const [name, at] of Object.entries(levers)) expect(await java.exec(`execute if block ${at.join(" ")} lever[powered=true]`), `lever of ${name}`).toContain("passed");
    return {rounds, java: runtime?.runtime.java ?? paths.java};
  } finally { await java.stop(); }
}

/** Bedrock lets nothing but a breeze shoot its charge, so only Java is measured. */
const inBedrock = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).filter(([name]) => !name.startsWith("breeze")));
const probe = `
import {system, world, ItemStack} from "@minecraft/server";
import "./main.js";
const items = ${JSON.stringify(inBedrock(items))}, winds = ${JSON.stringify(inBedrock(winds))}, kinds = ${JSON.stringify(kinds)}, names = Object.keys(items), late = name => name.startsWith("late.");
system.afterEvents.scriptEventReceive.subscribe(async event => {
  if (event.id !== "probe:bursts") return;
  try {
    const dim = world.getDimension("overworld"), vector = ([x, y, z]) => ({x, y, z});
    for (let i = 0; i < ${ROUNDS}; i++) {
      for (const item of dim.getEntities({type: "minecraft:item"})) item.remove();
      const drop = name => { const item = dim.spawnItem(new ItemStack("minecraft:" + kinds[names.indexOf(name) % kinds.length]), vector(items[name])); item.clearVelocity(); item.teleport(vector(items[name])); return [name, item]; };
      const dropped = Object.fromEntries(names.filter(name => !late(name)).map(drop)), tracks = {};
      await system.waitTicks(8);
      for (const {at, motion} of Object.values(winds)) dim.spawnEntity("minecraft:wind_charge_projectile", vector(at)).applyImpulse(vector(motion));
      await system.waitTicks(3);
      Object.assign(dropped, Object.fromEntries(names.filter(late).map(drop)));
      for (let tick = 0; tick < ${WATCHED + 15}; tick++) {
        for (const [name, item] of Object.entries(dropped)) { const {x, y, z} = item.location; (tracks[name] ??= []).push([x, y, z]); }
        await system.waitTicks(1);
      }
      for (const [name, track] of Object.entries(tracks)) console.warn("BURST " + JSON.stringify({round: i, name, track: track.map(at => at.map(n => Number(n.toFixed(4))))}));
    }
    console.warn("BURSTS_DONE " + JSON.stringify({still: Object.entries(${JSON.stringify(inBedrock(levers))}).filter(([, at]) => !dim.getBlock(vector(at)).permutation.getState("open_bit")).map(([name]) => name)}));
  } catch (error) { console.warn("BURSTS_DONE " + JSON.stringify({error: String(error) + error.stack})); }
});
`;
async function runBedrock(world: string): Promise<Round[]> {
  const pack = join(world, "behavior_packs/je2be_init"), manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  writeFileSync(join(pack, "scripts/probe.js"), probe);
  manifest.modules.find((module: {type: string}) => module.type === "script").entry = "scripts/probe.js";
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const bds = await BedrockServer.start({world, worldSettings: "preserve"});
  try {
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    bds.console("tickingarea add 0 -60 0 47 -60 127 probe true");
    bds.console("scriptevent probe:bursts");
    await bds.waitForLog(line => line.includes("BURSTS_DONE"), 60_000, "wind bursts");
    expect(jsonLines<{error?: string; still?: string[]}>(bds.log, "BURSTS_DONE")[0], bds.log.slice(-15).join("\n")).toEqual({still: []});
    expect(bds.log.filter(line => line.includes("wind burst:"))).toEqual([]);
    const rounds: Round[] = Array.from({length: ROUNDS}, () => ({}));
    for (const {round, name, track} of jsonLines<{round: number; name: string; track: Track}>(bds.log, "BURST")) rounds[round]![name] = track;
    return rounds;
  } finally { await bds.stop(); }
}

const golden = new URL("./wind-bursts.java.json", import.meta.url);
type Recorded = Record<string, Summary>;
const read = (): Recorded => { try { return JSON.parse(readFileSync(golden, "utf8")) as Recorded; } catch { return {}; } };

it.each(Object.keys(versions) as (string)[])("moves dropped items by wind bursts as Java %s does", async version => {
  const work = mkdtempSync(join(tmpdir(), "je2be-bursts-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    const recorded = await runJava(version, input), java = summarize(recorded.rounds, version);
    if (process.env.JE2BE_RECORD) writeFileSync(golden, JSON.stringify({...read(), [version]: java}, null, 1).replace(/\[\s+([^[\]]*?)\s+\]/g, (_, list: string) => `[${list.replace(/\s+/g, " ")}]`) + "\n");
    convertWorld(input, converted, {java: recorded.java, chunkerJar, rewrite: await rewriteResources()});
    const bedrock = summarize(await runBedrock(converted), version);
    if (process.env.JE2BE_BURSTS_OUT) writeFileSync(`${process.env.JE2BE_BURSTS_OUT}-${version}.json`, JSON.stringify({java, bedrock}));

    const rules = windBurstRules(versions[version]!), expected = read()[version]!;
    for (const [edition, {power, items: seen}] of Object.entries({java, bedrock})) for (const [name, {moved, first, share}] of Object.entries(seen)) {
      const station = name.split(".")[0]!, what = `${edition} ${name} ${JSON.stringify(seen[name])}`;
      if (!rules) { expect([moved, first], what).toEqual([Array(ROUNDS).fill(0), Array(ROUNDS).fill(0)]); continue; }
      const [least, most] = station === "breeze" ? rules.breeze : rules.power;
      for (const value of power[station]!) {
        expect(value, `${edition} ${station}`).toBeGreaterThan(least - 0.011);
        expect(value, `${edition} ${station}`).toBeLessThan(most + 0.011);
      }
      // The burst sees the same share of the item in every round and in both editions.
      const recorded = expected.items[name]!.share.find(value => value !== null);
      for (const [i, value] of share.entries()) {
        if (value !== null) expect(Math.abs(value - (recorded ?? value)), what).toBeLessThan(0.03);
        // What these bursts push stays on the floor, whose friction is the same in both editions. The others can fly.
        if (station === "high" || station === "low") expect(Math.abs(moved[i]! - 2.427 * first[i]!), what).toBeLessThan(0.03);
      }
    }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 240_000);
