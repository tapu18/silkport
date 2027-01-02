import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, jsonLines, paths, rewriteResources } from "@je2be/bridge";
import { burstPush, knockedBack, newestWindBurstRules, struckPoint, type WindBurstRules } from "../../core/src/features/entity/wind-burst.ts";
import { windBurstRules } from "../../core/src/command/version.ts";
import { CommandParser, serializeCommandIR, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { fixedJavaDataVersion, fixedJavaVersion, convertWorld, INIT_LOG_MARK } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../bridge/src/scenario/java-version.ts";

// #1968: how the burst of a wind charge throws mobs and players. Each edition runs the same bursts three times. The first move of
// a target is the velocity that the burst gave it.
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${(JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}}).chunker.version}.jar`);
type Place = [x: number, y: number, z: number];
const versions = {"1.20.4": 3700, "1.20.5": 3837, "1.21.1": 3955, [fixedJavaVersion]: fixedJavaDataVersion} as Record<string, number>;
type Version = string;
const ROUNDS = 3, WATCHED = 40, SIZE = 47, DEPTH = 92;
interface Target { type: string; at: Place; noAi?: true; resistance?: number }
const targets: Record<string, Target> = {}, winds: Record<string, {at: Place; motion: Place; breeze?: true; owner?: Place}> = {};
const blocks = [`fill 0 -61 0 ${SIZE} -61 ${DEPTH} obsidian`];
/** Bursts on the floor, far enough apart that the farthest of them, 8 blocks, stays with its own targets. */
const center = (i: number): Place => [8.5 + 16 * (i % 3) - (i % 3 ? 1 : 0), -60, 8.5 + 15 * Math.floor(i / 3)];
let stations = 0;
function station(name: string, around: readonly {name: string; type: string; distance: number; noAi?: true}[], motion?: Place) {
  const [x, y, z] = center(stations++);
  winds[name] = motion ? {at: [x - 3, y + 0.45, z], motion} : {at: [x, -57, z], motion: [0, -0.5, 0]};
  for (const [i, {name: target, type, distance, noAi}] of around.entries()) {
    const angle = 2 * Math.PI * i / around.length;
    targets[`${name}.${target}`] = {type, at: [x + Math.cos(angle) * distance, y, z + Math.sin(angle) * distance].map(n => Number(n.toFixed(2))) as Place, ...(noAi && {noAi})};
  }
  return [Math.floor(x), y, Math.floor(z)] as Place;
}
const distances = [1.2, 1.6, 2, 3, 5, 6.5];
const ring = (type: string) => station(type, distances.map(distance => ({name: String(distance), type, distance})));
// A shulker shoots at players up to 16 blocks away, and its bullet lifts them, so it is far from their station.
station("still", [...["iron_golem", "armor_stand", "sheep", "shulker"].map(type => ({name: type, type, distance: 1.8})), {name: "no_ai", type: "pig", distance: 1.8, noAi: true}]);
ring("villager");
ring("zombie");
ring("pig");
station("kinds", ["hoglin", "spider", "pig"].map(type => ({name: type, type, distance: 1.8})));
station("player", [1.5, 2, 3, 5].map(distance => ({name: String(distance), type: "player", distance})));
{
  // Beside a pillar, which hides a part of each.
  const [x, y, z] = station("wall", [{name: "villager", type: "villager", distance: 2}, {name: "pig", type: "pig", distance: 2}]);
  targets["wall.villager"]!.at[2] += 0.9;
  targets["wall.pig"]!.at[2] += 0.9;
  targets["wall.open"] = {type: "pig", at: [center(6)[0], y, center(6)[2] - 2]};
  blocks.push(`setblock ${x + 1} ${y} ${z + 1} obsidian`, `setblock ${x - 1} ${y} ${z + 1} obsidian`);
}
station("hit", [{name: "pig", type: "pig", distance: 0}], [0.9, 0, 0]);
// More that are hit: after a longer flight, off the middle, across, and others than a pig (#2116).
function hit(name: string, type: string, from: Place, motion: Place, more: {resistance?: number; owner?: Place} = {}) {
  const [x, y, z] = center(stations), at = ([dx, dy, dz]: Place): Place => [x + dx, y + dy, z + dz], {resistance, owner} = more;
  station(name, [{name: "target", type, distance: 0}]);
  winds[name] = {at: at(from), motion, ...(owner && {owner: at(owner)})};
  if (resistance !== undefined) targets[`${name}.target`]!.resistance = resistance;
}
const east: Place = [0.9, 0, 0];
hit("hit_late", "pig", [-6, 0.45, 0], east);
hit("hit_off", "pig", [-3, 0.45, 0.3], east);
hit("hit_across", "pig", [-3, 0.45, -2.7], [0.6, 0, 0.6]);
hit("hit_golem", "iron_golem", [-3, 1, 0], east);
hit("hit_zombie", "zombie", [-3, 1, 0], east);
hit("hit_half", "zombie", [-3, 1, 0], east, {resistance: 0.5});
hit("hit_player", "player", [-3, 1, 0], east);
hit("hit_owner", "pig", [-3, 0.45, 0], east, {owner: [4, 0, 5]});
const isHit = (name: string) => name.startsWith("hit");
// Bedrock lets nothing but a breeze shoot its charge, so only Java is measured.
station("shot", [1.6, 3, 5].map(distance => ({name: String(distance), type: "pig", distance})));
winds.shot!.breeze = true;
const names = Object.keys(targets), players = names.filter(name => targets[name]!.type === "player"), mobs = names.filter(name => !players.includes(name));
const bot = (name: string) => `Bot${players.indexOf(name)}`;
type Track = Place[];
type Round = Record<string, Track>;

/** Java's eyes of the adults. */
const eyes: Record<string, number> = {pig: 0.765, villager: 1.62, zombie: 1.74, player: 1.62, iron_golem: 2.295, armor_stand: 1.7775, sheep: 1.235, hoglin: 1.19, spider: 0.65};
/** The target of each station that sees all of the burst. It tells the power, which 1.20.4 picks anew for each burst. */
const references: Record<string, string> = {pig: "2", villager: "2", zombie: "2", player: "2", still: "sheep", kinds: "pig", wall: "open", shot: "1.6"};
const GROUNDED = 0.0784;
interface Seen { first: number[]; rise: number[]; moved: number[]; share: (number | null)[] }
interface Summary { power: Record<string, number[]>; targets: Record<string, Seen> }
const round = (n: number, digits = 3) => Number(n.toFixed(digits)) + 0;
function firstMove(track: Track): {first: number; rise: number} {
  const [x0, y0, z0] = track[0]!, step = track.findIndex(([x, , z]) => Math.hypot(x - x0, z - z0) > 1e-3);
  return step < 0 ? {first: 0, rise: 0} : {first: Math.hypot(track[step]![0] - x0, track[step]![2] - z0), rise: track[step]![1] - y0};
}
function summarize(rounds: Round[], version: Version): Summary {
  const summary: Summary = {power: {}, targets: {}}, rules = windBurstRules(versions[version]!) ?? newestWindBurstRules;
  for (const tracks of rounds) for (const [station, {at: [x, , z], breeze}] of Object.entries(winds)) {
    const names = Object.keys(targets).filter(name => name.startsWith(`${station}.`) && tracks[name]), reference = `${station}.${references[station]}`;
    const from: Place = [x, rules.origin === "hit" ? -59.75 : -60, z], scale = breeze ? 1 : rules.scale;
    const pushed = (name: string, power: number) => {
      const push = burstPush(from, targets[name]!.at, eyes[targets[name]!.type] ?? 0, power, scale, 1);
      return Math.hypot(push[0], push[2]);
    };
    let low = 0, high = 100;
    if (tracks[reference]) {
      const {first} = firstMove(tracks[reference]!);
      for (let i = 0; i < 60; i++) { const middle = (low + high) / 2; if (pushed(reference, middle) < first) low = middle; else high = middle; }
      (summary.power[station] ??= []).push(round(low, 2));
    }
    for (const name of names) {
      const track = tracks[name]!, {first, rise} = firstMove(track), all = isHit(station) ? 0 : pushed(name, low), end = track[Math.min(WATCHED, track.length - 1)]!;
      const seen = summary.targets[name] ??= {first: [], rise: [], moved: [], share: []};
      seen.first.push(round(first));
      seen.rise.push(round(rise));
      seen.moved.push(round(Math.hypot(end[0] - track[0]![0], end[2] - track[0]![2]), 2));
      seen.share.push(all > 0.03 ? round(first / all, 2) : null);
    }
  }
  return summary;
}

/** The boxes of what the charges hit: half the width, and the height. */
const boxes: Record<string, [half: number, height: number]> = {pig: [0.45, 0.9], zombie: [0.3, 1.95], player: [0.3, 1.8], iron_golem: [0.7, 2.7]};
/** What Java gives the target of a hit at a power between those that it picks from. */
function thrown(name: string, rules: WindBurstRules, power: number): {first: number; rise: number} {
  const {type, at, resistance} = targets[name]!, {at: launch, motion, owner} = winds[name.split(".")[0]!]!, [x, y, z] = at, [half, height] = boxes[type]!;
  const from = struckPoint(rules, launch, motion, {min: [x - half, y, z - half], max: [x + half, y + height, z + half]}), still: Place = [0, -GROUNDED, 0];
  const own = type === "iron_golem" ? 1 : resistance ?? 0, hit = rules.fromShooter && !owner ? still : knockedBack(still, owner && rules.fromShooter ? [x - owner[0], z - owner[2]] : [motion[0], motion[2]], own, true);
  const push = burstPush(from, at, eyes[type]!, power, rules.scale, 1);
  return {first: Math.hypot(hit[0] + push[0], hit[2] + push[2]), rise: Math.max(0, hit[1] + push[1])};
}

async function runJava(version: Version, input: string): Promise<{rounds: Round[]; java: string}> {
  const data = versions[version]!, runtime = version === fixedJavaVersion ? undefined : await scenarioJavaVersion({version, ...(data < 3953 && {enabledPacks: ["update_1_21"]})}, true);
  const at = (place: Place) => place.map(n => n.toFixed(2)).join(" "), plain = {functions: {"probe:nothing": ["say nothing"]}};
  const pack = {functions: {
    "probe:place": [
      ...mobs.map(name => `summon ${targets[name]!.type} ${at(targets[name]!.at)} {Tags:["${name}","mob"]${targets[name]!.noAi ? ",NoAI:1b" : ""}}`),
      `execute as @e[tag=mob,type=!armor_stand] run attribute @s ${data < 4080 ? "generic." : ""}movement_speed base set 0`,
      ...mobs.filter(name => targets[name]!.resistance !== undefined).map(name => `execute as @e[tag=${name}] run attribute @s ${data < 4080 ? "generic." : ""}knockback_resistance base set ${targets[name]!.resistance}`),
      ...Object.values(winds).flatMap(({owner}) => owner ? [`summon cow ${at(owner)} {NoAI:1b,UUID:[I;1,2,3,4]}`] : []),
      ...players.map(name => `tp ${bot(name)} ${at(targets[name]!.at)}`),
    ],
    "probe:fire": Object.entries(winds).map(([name, {at: from, motion, breeze, owner}]) => `summon ${breeze && data >= 3837 ? "breeze_wind_charge" : "wind_charge"} ${at(from)} {Tags:["${name}"],Motion:[${motion.map(n => `${n}d`).join(",")}]${owner ? ",Owner:[I;1,2,3,4]" : ""}}`),
    "probe:tick": names.map(name => `execute as ${players.includes(name) ? bot(name) : `@e[tag=${name}]`} run data modify storage probe:s "${name}" append from entity @s Pos`),
  }, functionTags: {"minecraft:tick": {values: ["probe:tick"]}}};
  const java = await startScenarioJava(plain, runtime, JavaServer.startCarpet);
  try {
    for (const rule of ["doMobSpawning", "minecraft:spawn_mobs", "doDaylightCycle", "minecraft:advance_time"]) await java.exec(`gamerule ${rule} false`);
    await java.exec("time set midnight");
    await java.exec("difficulty easy");
    await java.exec(`forceload add 0 0 ${SIZE} ${DEPTH}`);
    await loadScenarioDatapack(java, plain, [], runtime);
    await java.exec("tick unfreeze");
    await java.waitGameTicks(5);
    for (const block of blocks) expect(await java.exec(block)).toMatch(/filled|Changed/);
    await java.dump({});
    cpSync(java.worldDirectory, input, {recursive: true});
    for (const name of players) { await java.spawnFakePlayer(bot(name), targets[name]!.at); await java.exec(`gamemode survival ${bot(name)}`); }
    await loadScenarioDatapack(java, pack, [], runtime);
    // Players that have just joined take no hit.
    await java.waitGameTicks(60);
    const rounds: Round[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      await java.exec("kill @e[type=!player]");
      // What a kill drops lies around the targets.
      await java.waitGameTicks(22);
      await java.exec("kill @e[type=!player]");
      await java.exec("function probe:place");
      await java.waitGameTicks(10);
      for (const name of names) await java.exec(`data remove storage probe:s "${name}"`);
      await java.exec("function probe:fire");
      await java.waitGameTicks(WATCHED + 12);
      const tracks: Round = {};
      for (const name of names) {
        const answer = await java.exec(`data get storage probe:s "${name}"`);
        tracks[name] = [...answer.matchAll(/\[(-?[\d.E-]+)d, (-?[\d.E-]+)d, (-?[\d.E-]+)d\]/g)].map(([, x, y, z]) => [Number(x), Number(y), Number(z)]);
        expect(tracks[name]!.length, `${name}: ${answer.slice(0, 200)}`).toBeGreaterThan(WATCHED);
      }
      rounds.push(tracks);
    }
    return {rounds, java: runtime?.runtime.java ?? paths.java};
  } finally { await java.stop(); }
}

const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const prepared = ["execute as @e[tag=no_ai] run data merge entity @s {NoAI:1b}", ...new Set(Object.values(targets).flatMap(({resistance}) => resistance === undefined ? [] :
  [`execute as @e[tag=resistance_${resistance}] run attribute @s minecraft:knockback_resistance base set ${resistance}`]))].map(line => {
  const parsed = parser.parse(line);
  if (!parsed.ok) throw Error(parsed.error.message);
  return serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: toCommandIR(line, parsed.nodes)});
});
const inBedrock = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).filter(([name]) => !name.startsWith("shot")));
/** Without the runtime, for what Bedrock does by itself. */
const raw = process.env.JE2BE_BURSTS_RAW === "1";
const probe = `
import {system, world, GameMode} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
${raw ? "" : 'import * as main from "./main.js";'}
const targets = ${JSON.stringify(inBedrock(targets))}, winds = ${JSON.stringify(inBedrock(winds))}, players = ${JSON.stringify(players)}, names = Object.keys(targets);
const types = {villager: "minecraft:villager_v2"}, prepared = ${JSON.stringify(prepared)};
system.afterEvents.scriptEventReceive.subscribe(async event => {
  if (event.id !== "probe:bursts") return;
  try {
    const dim = world.getDimension("overworld"), vector = ([x, y, z]) => ({x, y, z});
    dim.runCommand("difficulty easy");
    dim.runCommand("time set midnight");
    const bots = Object.fromEntries(players.map((name, i) => [name, spawnSimulatedPlayer({...vector(targets[name].at), dimension: dim}, "Bot" + i, GameMode.Survival)]));
    await system.waitTicks(20);
    const place = name => {
      if (bots[name]) { bots[name].teleport(vector(targets[name].at)); return bots[name]; }
      for (;;) {
        const mob = dim.spawnEntity(types[targets[name].type] ?? "minecraft:" + targets[name].type, vector(targets[name].at));
        if (mob.getComponent("minecraft:is_baby")) { mob.remove(); continue; }
        mob.addTag(name);
        if (targets[name].noAi) mob.addTag("no_ai");
        if (targets[name].resistance !== undefined) mob.addTag("resistance_" + targets[name].resistance);
        mob.getComponent("minecraft:movement")?.setCurrentValue(0);
        return mob;
      }
    };
    for (let i = 0; i < ${ROUNDS}; i++) {
      for (const entity of dim.getEntities({excludeTypes: ["minecraft:player"]})) entity.remove();
      await system.waitTicks(5);
      const placed = Object.fromEntries(names.map(name => [name, place(name)])), tracks = {};
      const owners = new Map(Object.values(winds).flatMap(({owner}) => {
        if (!owner) return [];
        const cow = dim.spawnEntity("minecraft:cow", vector(owner));
        cow.getComponent("minecraft:movement").setCurrentValue(0);
        return [[owner.join(), cow]];
      }));
      await system.waitTicks(2);
      ${raw ? "" : 'for (const line of prepared) { const {core} = main.session.execute(main.deserializeCommandIR(line).document.ir); if (!core?.success) throw Error(JSON.stringify(core)); }'}
      await system.waitTicks(8);
      for (const {at, motion, owner} of Object.values(winds)) {
        const wind = dim.spawnEntity("minecraft:wind_charge_projectile", vector(at));
        if (owner) wind.getComponent("minecraft:projectile").owner = owners.get(owner.join());
        wind.applyImpulse(vector(motion));
      }
      for (let tick = 0; tick < ${WATCHED + 12}; tick++) {
        for (const [name, entity] of Object.entries(placed)) if (entity.isValid) {
          const {x, y, z} = entity.location;
          (tracks[name] ??= []).push([x, y, z]);
        }
        await system.waitTicks(1);
      }
      const short = list => list.map(at => at.map(n => Number(n.toFixed(4))));
      for (const [name, track] of Object.entries(tracks)) console.warn("BURST " + JSON.stringify({round: i, name, track: short(track)}));
    }
    console.warn("BURSTS_DONE {}");
  } catch (error) { console.warn("BURSTS_DONE " + JSON.stringify({error: String(error) + error.stack})); }
});
`;
async function runBedrock(world: string): Promise<Round[]> {
  const pack = join(world, "behavior_packs/je2be_init"), manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  writeFileSync(join(pack, "scripts/probe.js"), probe);
  manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
  manifest.modules.find((module: {type: string}) => module.type === "script").entry = "scripts/probe.js";
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const bds = await BedrockServer.start({world, betaApis: true, worldSettings: "preserve"});
  try {
    if (!raw) await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    bds.console(`tickingarea add 0 -60 0 ${SIZE} -60 ${DEPTH} probe true`);
    bds.console("scriptevent probe:bursts");
    await bds.waitForLog(line => line.includes("BURSTS_DONE"), 60_000, "wind bursts");
    expect(jsonLines<{error?: string}>(bds.log, "BURSTS_DONE")[0], bds.log.slice(-15).join("\n")).toEqual({});
    expect(bds.log.filter(line => line.includes("wind burst:"))).toEqual([]);
    const rounds: Round[] = Array.from({length: ROUNDS}, () => ({}));
    for (const {round, name, track} of jsonLines<{round: number; name: string; track: Track}>(bds.log, "BURST")) rounds[round]![name] = track;
    return rounds;
  } finally { await bds.stop(); }
}

const golden = new URL("./wind-burst-mobs.java.json", import.meta.url);
type Recorded = Record<string, Summary>;
const read = (): Recorded => { try { return JSON.parse(readFileSync(golden, "utf8")) as Recorded; } catch { return {}; } };

it.each(Object.keys(versions) as Version[])("throws mobs and players by wind bursts as Java %s does", async version => {
  const work = mkdtempSync(join(tmpdir(), "je2be-burst-mobs-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted"), out = process.env.JE2BE_BURSTS_OUT;
    const recorded = await runJava(version, input), java = summarize(recorded.rounds, version);
    if (process.env.JE2BE_RECORD) writeFileSync(golden, JSON.stringify({...read(), [version]: java}, null, 1).replace(/\[\s+([^[\]]*?)\s+\]/g, (_, list: string) => `[${list.replace(/\s+/g, " ")}]`) + "\n");
    convertWorld(input, converted, {java: recorded.java, chunkerJar, rewrite: await rewriteResources()});
    const bedrock = summarize(await runBedrock(converted), version);
    if (out) writeFileSync(`${out}-${version}${raw ? "-raw" : ""}.json`, JSON.stringify({java, bedrock}));
    if (raw) return;

    const rules = windBurstRules(versions[version]!) ?? newestWindBurstRules, expected = read()[version]!, fixed = rules.power[0] === rules.power[1];
    for (const [edition, {power, targets: seen}] of Object.entries({java, bedrock})) {
      expect(Object.keys(seen).sort(), edition).toEqual(Object.keys(expected.targets).filter(name => edition === "java" || !name.startsWith("shot.")).sort());
      for (const [station, values] of Object.entries(power)) {
        const [least, most] = station === "shot" ? rules.breeze : rules.power;
        for (const value of values) {
          expect(value, `${edition} ${station}`).toBeGreaterThan(least - 0.011);
          expect(value, `${edition} ${station}`).toBeLessThan(most + 0.011);
        }
      }
      for (const [name, {first, rise, share}] of Object.entries(seen)) {
        const what = `${edition} ${name} ${JSON.stringify(seen[name])}`, wanted = expected.targets[name]!, part = wanted.share.find(value => value !== null);
        const target = targets[name]!, wind = winds[name.split(".")[0]!]!;
        for (const [i, value] of first.entries()) {
          if (isHit(name) && !fixed) {
            const [least, most] = rules.power, steps = 200;
            const off = Array.from({length: steps + 1}, (_, step) => thrown(name, rules, least + (most - least) * step / steps)).map(of => Math.max(Math.abs(of.first - value), Math.abs(of.rise - rise[i]!)));
            expect(Math.min(...off), what).toBeLessThan(0.004);
          } else if (fixed || wanted.first.every(speed => speed === 0) && !name.endsWith(".6.5")) {
            expect(Math.abs(value - wanted.first[i]!), what).toBeLessThan(0.004);
            expect(Math.abs(rise[i]! - wanted.rise[i]!), what).toBeLessThan(0.004);
          } else if (share[i] !== null) {
            // The farthest target may have been out of reach in each round of the record.
            expect(Math.abs(share[i]! - (part ?? 1)), what).toBeLessThan(0.03);
            // Up and away go together, less the gravity. The floor stops what is left below 0.
            const up = value * (target.at[1] + (eyes[target.type] ?? 0) + 60) / Math.hypot(target.at[0] - wind.at[0], target.at[2] - wind.at[2]) - GROUNDED;
            expect(Math.abs(rise[i]! - Math.max(0, up)), what).toBeLessThan(0.004);
          }
        }
      }
    }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 240_000);
