import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Vector3 } from "@minecraft/server";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources } from "@je2be/bridge";
import { fixedJavaDataVersion, fixedJavaVersion, collectWarnings, convertWorld, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { potionEffects, sharedDuration, splashShare, type PotionRules } from "@je2be/core/host";
import { parseSnbt, potionRules } from "@je2be/core";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../bridge/src/scenario/java-version.ts";
import { javaTicks } from "../../bridge/src/scenario/run.ts";
import type { ScenarioDatapack } from "../../bridge/src/scenario/types.ts";

// #1790: potions with custom effects. A player takes them out of a chest, or gets them from a command, and throws or drinks them.
// Java is recorded in potions.java.json (JE2BE_RECORD=1), and the converted world does the same in BDS.
const golden = new URL("./potions.java.json", import.meta.url);
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const bot = "PotionBot";

const kill = `{id:"minecraft:instant_damage",amplifier:28b,duration:-1}`, harm = `{id:"minecraft:instant_damage",duration:1}`;
const slow = `{id:"minecraft:slowness",amplifier:1b,duration:1000}`, forever = `{id:"minecraft:weakness",duration:-1}`;
interface Trial {
  item: string;
  effects: string;
  /** Where the stack comes from: a slot of the chest of the converted world, or a function. */
  from?: "give" | "replace" | "loot";
  /** The target 5.5 blocks ahead, out of the player's reach, so that the splash misses the player. Without one, the player drinks. */
  target?: "villager" | "zombie" | "armor_stand";
  aim?: "body" | "beside" | "farther";
  plate?: true;
  /** Where the potion lands differs a little from Java, so BDS is compared with the share that the rules give for its own hit. */
  weakened?: true;
  /** The target rides a display. */
  rides?: true;
}
const trials: Record<string, Trial> = {
  "kills on a plate": {item: "splash_potion", effects: kill, target: "villager", plate: true},
  "kills beside the hit": {item: "splash_potion", effects: kill, target: "villager", aim: "beside"},
  "lasting effects": {item: "splash_potion", effects: `${slow},${forever},${harm}`, target: "villager"},
  "a rider of a display": {item: "splash_potion", effects: slow, target: "villager", rides: true},
  "heals the undead": {item: "splash_potion", effects: harm, target: "zombie"},
  "no effect on an armor stand": {item: "splash_potion", effects: slow, target: "armor_stand"},
  "a cloud": {item: "lingering_potion", effects: `${slow},${harm}`, target: "villager", aim: "beside"},
  "a drink": {item: "potion", effects: `${slow},${harm}`},
  "from give": {item: "splash_potion", effects: slow, from: "give", target: "villager"},
  "from item replace": {item: "splash_potion", effects: slow, from: "replace", target: "villager"},
  "weaker beside the hit": {item: "splash_potion", effects: `${slow},${harm}`, target: "villager", aim: "farther", weakened: true},
  "from a loot table": {item: "splash_potion", effects: slow, from: "loot", target: "villager"},
};
/** What becomes of the target: gone, or its health with its effects when they start. */
interface Outcome { gone: boolean; health?: number; effects?: [id: string, amplifier: number, duration: number][]; powered?: boolean }

const legacy = (version: string) => version === "1.20.4";
const contents = (version: string, effects: string) => legacy(version) ? `{custom_potion_effects:[${effects}]}` : `{custom_effects:[${effects}]}`;
const argument = (version: string, {item, effects}: Trial) => legacy(version) ? `${item}${contents(version, effects)}` : `${item}[potion_contents=${contents(version, effects)}]`;
const stack = (version: string, item: string, effects: string) => legacy(version) ? `{id:"minecraft:${item}",Count:1b,tag:${contents(version, effects)}}`
  : `{id:"minecraft:${item}",count:1,components:{"minecraft:potion_contents":${contents(version, effects)}}}`;

function datapack(version: string): ScenarioDatapack {
  const {effects} = trials["from a loot table"]!, entry = {type: "minecraft:item", name: "minecraft:splash_potion"};
  const loot = legacy(version) ? {...entry, functions: [{function: "minecraft:set_nbt", tag: contents(version, effects)}]}
    : {...entry, modifier: [{type: "minecraft:set_components", components: {"minecraft:potion_contents": {custom_effects: [{id: "minecraft:slowness", amplifier: 1, duration: 1000}]}}}]};
  return {
    lootTables: {"probe:potion": {pools: [{rolls: 1, entries: [loot]}]}},
    functions: {
      "probe:give": [`give ${bot} ${argument(version, trials["from give"]!)}`],
      "probe:replace": [`item replace entity ${bot} hotbar.0 with ${argument(version, trials["from item replace"]!)}`],
      "probe:loot": [`loot give ${bot} loot probe:potion`],
      "probe:rider": [`summon item_display 14.0 -60 8.5 {Passengers:[{id:"minecraft:villager",NoAI:1b,Tags:["target"]}]}`],
    },
  };
}

const value = (reply: string) => reply.replace(/^.*?data: /, "");
/** The place that the player looks at. */
const aimOf = ({target, aim}: Trial): [number, number, number] => !target ? [8.5, -50, 8.5] : aim === "beside" ? [14, -59, 10] : aim === "farther" ? [14, -59, 10.5] : [14, -58.4, 8.5];
/** How far the villager may be from where the probe saw it when the potion broke. */
const drift = 0.1;
/** Where the player stands. */
const stand = [8.5, -60, 8.5];
/** Players tick while Java is frozen, so an effect of the player runs down until the next command reads it (#2241). */
const late = 10;
/** The outcomes with the durations of the drinks that were read late put back to the recorded ones. */
const onTime = (outcomes: Record<string, Outcome>, expected: Record<string, Outcome> = {}): Record<string, Outcome> =>
  Object.fromEntries(Object.entries(outcomes).map(([name, outcome]) => [name, trials[name]!.target || !outcome.effects ? outcome : {...outcome,
    effects: outcome.effects.map(([id, amplifier, duration], index): [string, number, number] => {
      const full = expected[name]?.effects?.[index]?.[2] ?? duration;
      return [id, amplifier, duration <= full && duration >= full - late ? full : duration];
    })}]));

async function throwInJava(java: JavaServer, version: string, name: string, trial: Trial, slot: number): Promise<Outcome> {
  const {target, plate, rides, from} = trial, sel = target ? "@e[tag=target,limit=1]" : bot;
  const replies: string[] = [], run = async (command: string) => {
    const reply = await java.exec(command);
    replies.push(`${command}: ${reply}`);
    return reply;
  };
  await run("kill @e[type=!player]");
  await run(`setblock 14 -60 8 ${plate ? "stone_pressure_plate" : "air"}`);
  for (const command of [`clear ${bot}`, `effect clear ${bot}`, `effect give ${bot} instant_health 1 10`, `tp ${bot} ${stand.join(" ")}`]) await run(command);
  await javaTicks(java, 3);
  if (rides) await run("function probe:rider");
  else if (target) await run(`summon ${target} 14.0 -60 8.5 {NoAI:1b,Tags:["target"],Health:${target === "zombie" ? 10 : 20}f}`);
  if (from) await run(`function probe:${from}`);
  else await run(`item replace entity ${bot} hotbar.0 from block 8 -58 4 container.${slot}`);
  await run(`player ${bot} hotbar 1`);
  await run(`player ${bot} look at ${aimOf(trial).join(" ")}`);
  await javaTicks(java, 5);
  const before = value(await run(`data get entity ${sel} Health`));
  // Read before the use, which may be over by the time of the next command (#1912).
  const taken = value(await run(`data get entity ${bot} Inventory`));
  if (!taken.includes(trial.item)) throw Error(`${name}: the player does not hold the potion\n${replies.join("\n")}`);
  // From half a block farther away, the potion breaks on the floor before the target (#2241).
  const at = value(await run(`data get entity ${bot} Pos`)).slice(1, -1).split(",").map(parseFloat);
  if (stand.some((place, axis) => !(Math.abs(at[axis]! - place) < 0.05))) throw Error(`${name}: the player is not in place\n${replies.join("\n")}`);
  await run(`player ${bot} use ${target ? "once" : "continuous"}`);
  let result: Outcome = {gone: false};
  for (let tick = 0; tick < 45; tick++) {
    await javaTicks(java, 1);
    // A potion that falls short must not reach the player.
    if (target && !tick) await run(`tp ${bot} 4.5 -60 4.5`);
    const health = await run(`data get entity ${sel} Health`), list = await run(`data get entity ${sel} active_effects`);
    if (/No entity/.test(health)) { result = {gone: true}; break; }
    const read = parseSnbt(/: \[/.test(list) ? value(list) : "[]") as Parameters<typeof potionEffects>[0], {effects} = potionEffects(read);
    result = {gone: false, ...(target !== "armor_stand" && {health: parseFloat(value(health))}), effects: effects.map(({type, amplifier, duration}): [string, number, number] => [type, amplifier, duration]).sort()};
    // A dying mob stays for 20 ticks.
    if (parseFloat(value(health)) && (effects.length || value(health) !== before)) break;
  }
  await run(`player ${bot} stop`);
  if (value(await run(`data get entity ${bot} Inventory`)) === taken) throw Error(`${name}: the player did not use the potion\n${replies.join("\n")}`);
  // The damage of a drink knocks the player away in a random direction, and a teleport does not stop that (#2241).
  if (!target) await javaTicks(java, 25);
  if (!plate) return result;
  await javaTicks(java, 25);
  return {...result, powered: /passed/.test(await run("execute if block 14 -60 8 stone_pressure_plate[powered=true]"))};
}

/** The share of a splash, from a potion that breaks at a known place. The duration is 100000 in full. */
async function spreadInJava(java: JavaServer, version: string): Promise<Record<string, number>> {
  const shares: Record<string, number> = {}, type = legacy(version) ? "potion" : "splash_potion";
  for (const at of SPREAD) {
    const [target, x, y, z] = at;
    await java.exec("kill @e[type=!player]");
    await javaTicks(java, 1);
    await java.exec(`summon ${target} ${(24.5 + x).toFixed(2)} ${(-60 + y).toFixed(2)} ${(24.5 + z).toFixed(2)} {NoAI:1b,NoGravity:1b,Tags:["target"]}`);
    await javaTicks(java, 1);
    // It hits the floor in its first tick.
    await java.exec(`summon ${type} 24.5 -59.99 24.5 {Motion:[0d,-0.5d,0d],Item:${stack(version, "splash_potion", `{id:"minecraft:slowness",duration:100000}`)}}`);
    await javaTicks(java, 1);
    const reply = await java.exec("data get entity @e[tag=target,limit=1] active_effects[0].duration");
    shares[at.join(" ")] = /data: /.test(reply) ? Number(value(reply)) : 0;
  }
  return shares;
}
const SPREAD: [target: "pig" | "villager" | "iron_golem", x: number, y: number, z: number][] = [
  ["pig", 1, 0, 0], ["pig", 3.9, 0, 0], ["pig", 4.3, 0, 0], ["villager", 0.3, 0, 0], ["villager", 1, 0, 0], ["villager", 3, 0, 0], ["villager", 3.9, 0, 0],
  ["villager", 4.6, 0, 0], ["villager", 2, 0, 2], ["villager", 2.7, 0, 2.7], ["villager", 1, 1.5, 0], ["villager", 1, 2.1, 0], ["villager", 1, 2.3, 0],
  ["iron_golem", 2.6, 0, 0], ["iron_golem", 4.6, 0, 0],
];
const sizes = {pig: [0.9, 0.9], villager: [0.6, 1.95], iron_golem: [1.4, 2.7]} as const;

const probe = (bedrockIds: Record<string, string>) => `
import { GameMode, system, world } from "@minecraft/server";
import { LookDuration, spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
const trials = ${JSON.stringify(trials)}, types = ${JSON.stringify(bedrockIds)}, aims = ${JSON.stringify(Object.fromEntries(Object.entries(trials).map(([name, trial]) => [name, aimOf(trial)])))};
const call = id => { const source = "function " + id; return main.session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id, tag: false}}]}}); };
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:potions") return;
 try {
  const dim = world.getDimension("overworld"), floor = {x: 14, y: -60, z: 8};
  while (!main.session || !dim.getBlock(floor) || !dim.getBlock({x: 40, y: -60, z: 40})) await system.waitTicks(1);
  const p = spawnSimulatedPlayer({dimension: dim, x: 8.5, y: -60, z: 8.5}, "${bot}", GameMode.Survival);
  await system.waitTicks(5);
  const held = p.getComponent("minecraft:inventory").container;
  let hit, last, aimed, place;
  const find = async name => {
   for (let tick = 0; tick < 40; tick++) {
    const [found] = dim.getEntities({tags: ["target"]});
    if (found) return found;
    await system.waitTicks(1);
   }
   throw Error(name + ": no target");
  };
  for (const event of ["projectileHitBlock", "projectileHitEntity"]) world.afterEvents[event].subscribe(e => { hit = e.location; if (aimed?.isValid) place = aimed.location; });
  for (const [slot, [name, {target, aim, plate, rides, from}]] of Object.entries(trials).entries()) {
   for (const e of dim.getEntities({excludeTypes: ["minecraft:player"]})) e.remove();
   dim.setBlockType(floor, plate ? "minecraft:stone_pressure_plate" : "minecraft:air");
   held.clearAll();
   for (const {typeId} of p.getEffects()) p.removeEffect(typeId);
   const own = p.getComponent("minecraft:health");
   own.setCurrentValue(20);
   p.teleport({x: 8.5, y: -60, z: 8.5});
   await system.waitTicks(3);
   if (rides) call("probe:rider");
   else if (target) {
    const mob = dim.spawnEntity(types[target], {x: 14, y: -60, z: 8.5});
    mob.addTag("target");
    if (target === "zombie") mob.getComponent("minecraft:health").setCurrentValue(10);
    mob.getComponent("minecraft:movement")?.setCurrentValue(0);
   }
   if (from) call("probe:" + from);
   else held.setItem(0, dim.getBlock({x: 8, y: -58, z: 4}).getComponent("minecraft:inventory").container.getItem(slot));
   p.selectedSlotIndex = 0;
   const mob = target ? await find(name) : p, health = mob.getComponent("minecraft:health");
   for (let tick = 0; tick < 10; tick++) {
    // Mobs of Bedrock have no NoAI here, so they stay in place by force.
    if (target && !rides) mob.teleport({x: 14, y: -60, z: 8.5});
    p.lookAtLocation({x: aims[name][0], y: aims[name][1], z: aims[name][2]}, LookDuration.Instant);
    await system.waitTicks(1);
   }
   const before = health.currentValue;
   hit = last = place = undefined;
   aimed = mob;
   const used = p.useItemInSlot(0);
   let result = {gone: false};
   for (let tick = 0; tick < 45; tick++) {
    await system.waitTicks(1);
    if (target && !tick) p.teleport({x: 4.5, y: -60, z: 4.5});
    if (!hit) for (const e of dim.getEntities({type: "minecraft:splash_potion"})) last = e.location;
    if (!mob.isValid) { result = {gone: true}; break; }
    const effects = mob.getEffects().map(e => [e.typeId.replace("minecraft:", ""), e.amplifier, e.duration]).sort();
    result = {gone: false, ...(target !== "armor_stand" && {health: health.currentValue}), effects};
    if (health.currentValue && (effects.length || health.currentValue !== before)) break;
    if (target && !rides && health.currentValue) mob.teleport({x: 14, y: -60, z: 8.5});
   }
   if (!target) p.stopUsingItem();
   if (plate) { await system.waitTicks(25); result.powered = dim.getBlock(floor).permutation.getState("redstone_signal") > 0; }
   console.warn("POTION " + JSON.stringify({name, used, result, hit, last, place}));
  }
  console.warn("POTIONS_DONE");
 } catch (e) { console.warn("POTIONS_ERROR " + e + e.stack); }
});
`;

type Recorded = Record<string, {trials: Record<string, Outcome>; spread: Record<string, number>}>;
const read = (): Recorded => { try { return JSON.parse(readFileSync(golden, "utf8")) as Recorded; } catch { return {}; } };

it.each(["1.20.4", fixedJavaVersion])("gives the custom effects of potions as Java %s does (#1790)", async version => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === version)!);
  const runtime = legacy(version) ? await scenarioJavaVersion({version}, true) : undefined, pack = datapack(version);
  const work = mkdtempSync(join(tmpdir(), "je2be-potions-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    const java = await startScenarioJava(pack, runtime, JavaServer.startCarpet);
    let recorded: Recorded[string];
    try {
      await java.exec("tick freeze");
      for (const rule of ["doMobSpawning", "doDaylightCycle", "minecraft:spawn_mobs", "minecraft:advance_time"]) await java.exec(`gamerule ${rule} false`);
      await java.exec("time set midnight");
      await java.exec("fill 4 -61 4 30 -61 30 stone");
      await loadScenarioDatapack(java, pack, [], runtime);
      expect(await java.exec("setblock 8 -58 4 chest")).toContain("Changed the block");
      for (const [slot, trial] of Object.values(trials).entries()) expect(await java.exec(`item replace block 8 -58 4 container.${slot} with ${argument(version, trial)}`)).toContain("Replaced");
      await java.dump({});
      cpSync(java.worldDirectory, input, {recursive: true});
      await java.spawnFakePlayer(bot, [8.5, -60, 8.5]);
      await java.exec(`gamemode survival ${bot}`);
      const outcomes: Record<string, Outcome> = {};
      for (const [slot, [name, trial]] of Object.entries(trials).entries()) if (!trial.weakened) outcomes[name] = await throwInJava(java, version, name, trial, slot);
      recorded = {trials: onTime(outcomes, read()[version]?.trials), spread: await spreadInJava(java, version)};
    } finally { await java.stop(); }
    if (process.env.JE2BE_RECORD) writeFileSync(golden, JSON.stringify({...read(), [version]: recorded}, null, 1) + "\n");
    expect(recorded).toEqual(read()[version]);

    // The rules of the runtime give what this version gave at each distance.
    const rules = potionRules(legacy(version) ? 3700 : fixedJavaDataVersion) ?? {impact: "hit", distance: "box", cloudScale: 0.25, cloud: "feet"} satisfies PotionRules;
    for (const [name, duration] of Object.entries(recorded.spread)) {
      const [target, x, y, z] = name.split(" ").map((part, index) => index ? Number(part) : part) as [keyof typeof sizes, number, number, number];
      const [width, height] = sizes[target], share = splashShare(rules, [0, rules.impact === "start" ? 0.01 : 0, 0],
        {position: [x, y, z], boundingBox: {min: [x - width / 2, y, z - width / 2], max: [x + width / 2, y + height, z + width / 2]}}, false);
      expect(Math.abs(sharedDuration(100000, share) - duration), `${name}: ${share}`).toBeLessThanOrEqual(1);
    }

    const report = convertWorld(input, converted, {java: runtime?.runtime.java ?? paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(report.datapacks?.functions).toBeGreaterThanOrEqual(Object.keys(pack.functions).length);
    expect(collectWarnings(report).filter(({what, detail}) => /potion/.test(`${what} ${detail}`))).toEqual([]);
    const dir = join(converted, "behavior_packs/je2be_init"), manifestPath = join(dir, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(dir, "scripts/probe.js"), probe({villager: "minecraft:villager_v2", zombie: "minecraft:zombie", armor_stand: "minecraft:armor_stand"}));
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    const results: Record<string, {used: boolean; result: Outcome; hit?: Vector3; last?: Vector3; place?: Vector3}> = {};
    try {
      bds.console("scriptevent probe:potions run");
      const line = await bds.waitForLog(l => /POTIONS_(DONE|ERROR)/.test(l), 90_000, "potions");
      for (const l of bds.log) {
        const found = l.split("POTION {")[1];
        if (found) { const {name, ...rest} = JSON.parse("{" + found); results[name] = rest; }
      }
      expect(line, bds.log.slice(-15).join("\n")).not.toContain("POTIONS_ERROR");
    } finally { await bds.stop(); }
    if (process.env.JE2BE_POTIONS_OUT) writeFileSync(`${process.env.JE2BE_POTIONS_OUT}-${version}.json`, JSON.stringify({recorded, results}, null, 1));
    const weak = results["weaker beside the hit"]!, broke = (rules.impact === "start" ? weak.last : weak.hit)!;
    // The runtime may have used a place a little off the one that the probe saw. The potion breaks where that does not change the damage (#1912).
    const shares = [-drift, 0, drift].flatMap(dx => [-drift, 0, drift].map(dz => {
      const x = weak.place!.x + dx, {y} = weak.place!, z = weak.place!.z + dz;
      return splashShare(rules, [broke.x, broke.y, broke.z], {position: [x, y, z], boundingBox: {min: [x - 0.3, y, z - 0.3], max: [x + 0.3, y + 1.9, z + 0.3]}}, false);
    }));
    const least = Math.min(...shares), most = Math.max(...shares), seen = `${JSON.stringify(weak)}: ${least} to ${most}`;
    expect(least, seen).toBeGreaterThan(0.2);
    expect(most, seen).toBeLessThan(0.9);
    const healths = new Set(shares.map(share => 20 - Math.trunc(6 * share + 0.5)));
    expect(healths.size, `the damage depends on the exact place: ${seen}`).toBe(1);
    expect([...healths], seen).toEqual([weak.result.health]);
    const lasted = weak.result.effects![0]![2];
    expect(lasted, seen).toBeGreaterThanOrEqual(sharedDuration(1000, least) - 3);
    expect(lasted, seen).toBeLessThanOrEqual(sharedDuration(1000, most) + 3);
    for (const [name, outcome] of Object.entries(recorded.trials)) {
      const {used, result} = results[name]!;
      expect(used, name).toBe(true);
      const {effects, ...rest} = result, {effects: expected, ...javaRest} = outcome;
      expect(rest, name).toEqual(javaRest);
      expect(effects?.map(([id, amplifier]) => [id, amplifier]), name).toEqual(expected?.map(([id, amplifier]) => [id, amplifier]));
      // The probe may see an effect a tick later than Java, and Bedrock's longest effect stands for an infinite one.
      for (const [index, [id, , duration]] of (expected ?? []).entries()) {
        const actual = effects![index]![2];
        if (duration === -1) expect(actual, `${name} ${id}`).toBeGreaterThan(10_000_000);
        else expect(Math.abs(actual - duration), `${name} ${id}: ${actual}, Java ${duration}`).toBeLessThanOrEqual(3);
      }
    }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
