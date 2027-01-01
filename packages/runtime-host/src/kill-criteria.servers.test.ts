import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths, rewriteResources, type JavaServer } from "@je2be/bridge";
import { collectWarnings, convertWorld, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { bedrockEntityType } from "@je2be/core";
import { hasAttributes } from "../../core/src/features/attribute/value.ts";
import { countedKillType } from "../../core/src/runtime/kill-criteria.ts";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { bot, functions, holders, killCriteria, killTrials, names, peer, typeDeath, typeFunctions, typeKill, typeSummon } from "../../bridge/src/scenario/runtime-host/kill-criteria.ts";
import { withBot, type ClickClient } from "../../../poc/tellraw-click/java-client.ts";

// #2053: what kills and deaths add to the criteria that count them, in Java and in the converted world.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
type Counts = Record<string, number>;
/** What each trial added: read by the line after each step's commands, and at the end. Zeros are left out. */
type Result = Record<string, {next: Counts; end: Counts}>;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const registries = JSON.parse(readFileSync(join(dirname(paths.commandsReport), "registries.json"), "utf8")) as Record<string, {entries: Record<string, unknown>}>;
/** Java can summon these. */
const types = Object.keys(registries["minecraft:entity_type"]!.entries).map(id => id.replace("minecraft:", "")).filter(id => id !== "player" && id !== "fishing_bobber").sort();
const living = types.filter(hasAttributes), compared = living.filter(countedKillType);
const datapack = {functions: {...functions, ...typeFunctions(compared)}};

async function waitTicks(server: JavaServer, ticks: number): Promise<void> {
  const now = async () => Number(/\d+/.exec(await server.exec("time query gametime"))![0]), end = await now() + ticks;
  await expect.poll(now, {timeout: 30_000, interval: 50}).toBeGreaterThanOrEqual(end);
}
const alive = async (server: JavaServer, holder: string) => /: (?!0\.0f)[\d.]+f/.test(await server.exec(`data get entity ${holder} Health`));
async function revive(server: JavaServer, clients: Record<string, ClickClient>): Promise<void> {
  // Commands no longer find a player who has been dead for a second.
  for (const holder of holders) await expect.poll(async () => {
    const lives = await alive(server, holder);
    if (!lives) clients[holder]!.respawn();
    return lives;
  }, {timeout: 5000, interval: 20}).toBe(true);
}

async function recordTrials(server: JavaServer, clients: Record<string, ClickClient>): Promise<Result> {
  const run = (command: string) => server.exec(command);
  const result: Result = {};
  for (const [name, {steps}] of Object.entries(killTrials)) {
    await revive(server, clients);
    for (const holder of holders) await run(`tp ${holder} ${holder === bot ? "8.5 -60 5.5" : "4.5 -60 5.5"}`);
    await run("function probe:zero");
    await run(`function probe:${name}_mobs`);
    await sleep(300);
    for (const [index, step] of steps.entries()) {
      if (typeof step === "number") await waitTicks(server, step);
      else if (typeof step === "object") await run(`function probe:${name}_${index}`);
      else if (step === "melee") {
        await run("data merge entity @e[type=cow,tag=mob,limit=1] {Health:0.5f}");
        const uuid = [...(await run("data get entity @e[type=cow,tag=mob,limit=1] UUID")).matchAll(/-?\d+(?=[,\]])/g)].map(Number);
        clients[bot]!.attack(uuid);
      } else {
        const victim = step === "wither_cow" ? "@e[type=cow,tag=mob,limit=1]" : bot;
        await run(`attribute ${victim} max_health base set 1`);
        if (step === "creeper") await run(`execute at ${bot} run summon creeper ~1 ~ ~ {Tags:["mob"],NoAI:1b,ignited:1b,Fuse:80s}`);
        else await run(`effect give ${victim} wither 20 9`);
      }
    }
    await sleep(steps.some(step => typeof step === "string") ? 1000 : 100);
    if (steps.includes("wither_bot") || steps.includes("creeper")) {
      // A player who joins or respawns cannot be hurt for a while.
      await expect.poll(() => alive(server, bot), {timeout: 10_000, message: name}).toBe(false);
      await revive(server, clients);
      await run(`attribute ${bot} max_health base set 20`);
      await run(`effect give ${bot} instant_health 1 10`);
    }
    const scores = (await server.dump({scores: true})).scores!;
    const read = (prefix: string): Counts => Object.fromEntries(holders.flatMap(holder => names.flatMap(id => {
      const value = scores.find(o => o.objective === prefix + id)!.scores.find(s => s.participant === holder)!.score;
      return value ? [[`${holder}.${id}`, value]] : [];
    })));
    result[name] = {next: read("next_"), end: read("")};
  }
  return result;
}

/** For each type, how often a player's kill of one and a player's death by one count. */
async function recordTypes(server: JavaServer, clients: Record<string, ClickClient>): Promise<Record<string, [killed: number, by: number]>> {
  await loadScenarioDatapack(server, {functions: {...datapack.functions, ...typeFunctions(types), ...Object.fromEntries(types.map(type => [`probe:type_${type}`, typeSummon(type)]))}}, []);
  await server.exec("function probe:types");
  for (const type of types) {
    await revive(server, clients);
    await server.exec(`function probe:type_${type}`);
    // A player who has just respawned may not be hurt yet.
    await expect.poll(() => server.exec(typeDeath), {timeout: 5000, interval: 20, message: type}).toMatch(living.includes(type) ? /Applied/ : /Applied|No entity/);
    await server.exec(typeKill);
  }
  const scores = (await server.dump({scores: true})).scores!;
  const get = (objective: string, holder: string) => scores.find(o => o.objective === objective)!.scores.find(s => s.participant === holder)?.score ?? 0;
  return Object.fromEntries(types.map(type => [type, [get(`k_${type}`, bot), get(`b_${type}`, peer)]]));
}

it("counts kills and deaths of a converted world as Java does", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-kills-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    let java: Result, javaTypes: Record<string, [number, number]>;
    const server = await startScenarioJava(datapack);
    try {
      await loadScenarioDatapack(server, datapack, []);
      await server.exec("function probe:init");
      await server.exec("gamerule spawn_mobs false");
      // The creeper must leave the ground under the players.
      await server.exec("gamerule mob_griefing false");
      await server.dump({});
      cpSync(server.worldDirectory, input, {recursive: true});
      [java, javaTypes] = await withBot(server, bot, undefined, first => withBot(server, peer, undefined, async second => {
        for (const holder of holders) await server.exec(`gamemode survival ${holder}`);
        await sleep(3500);
        const clients = {[bot]: first, [peer]: second}, trials = await recordTrials(server, clients);
        return [trials, await recordTypes(server, clients)];
      }));
    } finally { await server.stop(); }
    console.log("JAVA " + JSON.stringify(java));
    // Java counts every living type, and no other. It breaks an armor stand without a death.
    expect(javaTypes).toEqual(Object.fromEntries(types.map(type => [type, living.includes(type) ? [type === "armor_stand" ? 0 : 1, 1] : [0, 0]])));

    const report = convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(collectWarnings(report).filter(({code}) => code.includes("CRITERION"))).toEqual([]);
    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), `
import { EntityDamageCause, GameMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
const names = ${JSON.stringify(names)}, holders = ${JSON.stringify(holders)}, [bot, peer] = holders;
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:kills") return;
 try {
  const dim = world.getDimension("overworld");
  while (!main.session || !dim.isChunkLoaded({x: 14, y: -60, z: 14})) await system.waitTicks(1);
  const {session} = main, {scores} = session.state;
  const call = id => {
   const source = "function " + id;
   const result = session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id, tag: false}}]}});
   if (result.status !== "executed" || !result.core.success && result.core.error !== "no result") throw Error(id + " " + JSON.stringify(result));
  };
  const spots = {[bot]: {x: 8.5, y: -60, z: 5.5}, [peer]: {x: 4.5, y: -60, z: 5.5}};
  const players = Object.fromEntries(holders.map(name => [name, spawnSimulatedPlayer({dimension: dim, ...spots[name]}, name, GameMode.Survival)]));
  await system.waitTicks(80);
  const health = e => e.getComponent("minecraft:health")?.currentValue ?? 0;
  const revive = async name => {
   const p = players[name];
   if (!(health(p) > 0)) p.respawn();
   for (let i = 0; i < 100 && !(health(p) > 0); i++) await system.waitTicks(1);
   if (!(health(p) > 0)) throw Error(name + " did not respawn");
   p.teleport(spots[name]);
  };
  const trials = {};
  for (const [name, {steps}] of ${JSON.stringify(Object.entries(killTrials))}) {
   for (const holder of holders) await revive(holder);
   await system.waitTicks(2);
   call("probe:zero");
   await system.waitTicks(2);
   call("probe:" + name + "_mobs");
   await system.waitTicks(6);
   const cow = () => dim.getEntities({type: "minecraft:cow", tags: ["mob"]})[0];
   for (const [index, step] of steps.entries()) {
    if (typeof step === "number") await system.waitTicks(step);
    else if (typeof step === "object") call("probe:" + name + "_" + index);
    else {
     const victim = step === "melee" || step === "wither_cow" ? cow() : players[bot];
     victim.getComponent("minecraft:health").setCurrentValue(1);
     if (step === "melee") { players[bot].lookAtEntity(victim); if (!players[bot].attackEntity(victim)) throw Error("no attack"); }
     else if (step === "creeper") {
      const {x, y, z} = victim.location, creeper = dim.spawnEntity("minecraft:creeper", {x: x + 1, y, z});
      creeper.addTag("mob");
      creeper.triggerEvent("minecraft:start_exploding_forced");
     } else victim.addEffect("wither", 400, {amplifier: 9});
     for (let i = 0; i < 100 && victim.isValid && health(victim) > 0; i++) await system.waitTicks(1);
     if (victim.isValid && health(victim) > 0) throw Error(name + ": the victim lives");
    }
   }
   await system.waitTicks(4);
   const read = prefix => Object.fromEntries(holders.flatMap(holder => names.flatMap(id => {
    const value = scores.get(holder, prefix + id);
    return value ? [[holder + "." + id, value]] : [];
   })));
   trials[name] = {next: read("next_"), end: read("")};
  }
  console.warn("KILL_TRIALS " + JSON.stringify(trials));
  call("probe:types");
  const types = {};
  for (const [type, bedrock] of ${JSON.stringify(compared.map(type => [type, bedrockEntityType(`minecraft:${type}`)]))}) {
   await revive(peer);
   try {
    // BDS replaces the villagers of the old IDs at once.
    const one = dim.spawnEntity("minecraft:" + bedrock + (bedrock.endsWith("villager") ? "_v2" : ""), {x: 8.5, y: -58, z: 8.5});
    await system.waitTicks(1);
    for (let i = 0; i < 80 && health(players[peer]) > 0; i++) { players[peer].applyDamage(1000, {cause: EntityDamageCause.entityAttack, damagingEntity: one}); await system.waitTicks(1); }
    // A wither cannot be hurt while it appears.
    for (let i = 0; i < 400 && one.isValid && health(one) > 0; i++) { one.applyDamage(100000, {cause: EntityDamageCause.entityAttack, damagingEntity: players[bot]}); await system.waitTicks(1); }
    await system.waitTicks(2);
    if (one.isValid) one.remove();
   } catch (e) { types[type] = String(e); continue; }
   types[type] = [scores.get(bot, "k_" + type) ?? 0, scores.get(peer, "b_" + type) ?? 0];
  }
  console.warn("KILL_TYPES " + JSON.stringify(types));
  const saved = main.restoreState({get: key => world.getDynamicProperty(key)}).scores;
  console.warn("KILL_DONE " + JSON.stringify({criteria: names.map(name => saved.eventCriteria.get(name)), projected: world.scoreboard.getObjective("k_cow").getScore(players[bot])}));
 } catch (e) { console.warn("KILL_DONE ERROR " + e + e.stack); }
});
`);
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 31 0 31 kill_probe");
      bds.console("scriptevent probe:kills run");
      const done = await bds.waitForLog(l => l.includes("KILL_DONE"), 150_000, "kill criteria");
      const parsed = <T>(tag: string) => JSON.parse(bds.log.find(l => l.includes(tag))?.split(tag + " ")[1] ?? "null") as T;
      const trials = parsed<Result>("KILL_TRIALS"), bdsTypes = parsed<Record<string, unknown>>("KILL_TYPES");
      expect(done).not.toContain("ERROR");
      expect(bds.log.filter(l => l.includes("[je2be]") && /stopped|failed/.test(l))).toEqual([]);
      expect(trials).toEqual(java);
      expect(bdsTypes).toEqual(Object.fromEntries(compared.map(type => [type, javaTypes[type]])));
      expect(JSON.parse(done.split("KILL_DONE ")[1]!)).toEqual({criteria: names.map(name => killCriteria[name as keyof typeof killCriteria]), projected: 1});
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 400_000);
