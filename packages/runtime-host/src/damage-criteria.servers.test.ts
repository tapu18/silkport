import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths, rewriteResources, type JavaServer } from "@je2be/bridge";
import { collectWarnings, convertWorld, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { bot, damageTrials, functions, holders, names, peer } from "../../bridge/src/scenario/runtime-host/damage-criteria.ts";
import { withBot, type ClickClient } from "../../../poc/tellraw-click/java-client.ts";

// #2182: what damage adds to the criteria that count it, in Java and in the converted world.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
type Counts = Record<string, number>;
/** What each trial added: read by the line after each step's commands, and at the end. Zeros are left out. */
type Result = Record<string, {next: Counts; end: Counts}>;
/** Full resistance leaves nothing of a hit that no command deals, and Bedrock does not tell how much it was. */
const hidden = ["melee_resist_full", "melee_pvp_resist_full", "harm_resist_full"];
/** What absorption took from a fatal hit shows only after the command. */
const late = ["cow_lethal", "absorb_lethal"];
const withDifferences = (java: Result): Result => Object.fromEntries(Object.entries(java).map(([name, {next, end}]) => [name, hidden.includes(name) ? {next: {}, end: {}} : {next: late.includes(name) ? {} : next, end}]));
const datapack = {functions};
const spots: Record<string, [number, number, number]> = {[bot]: [8.5, -60, 5.5], [peer]: [6.5, -60, 5.5]};

async function waitTicks(server: JavaServer, ticks: number): Promise<void> {
  const now = async () => Number(/\d+/.exec(await server.exec("time query gametime"))![0]), end = await now() + ticks;
  await expect.poll(now, {timeout: 30_000, interval: 20}).toBeGreaterThanOrEqual(end);
}

async function recordTrials(server: JavaServer, clients: Record<string, ClickClient>): Promise<Result> {
  const run = (command: string) => server.exec(command);
  const result: Result = {};
  const uuid = async (holder: string) => [...(await run(`data get entity ${holder} UUID`)).matchAll(/-?\d+(?=[,\]])/g)].map(Number);
  for (const [name, {steps}] of Object.entries(damageTrials)) {
    for (const holder of holders) {
      await expect.poll(async () => {
        const lives = /: (?!0\.0f)[\d.]+f/.test(await run(`data get entity ${holder} Health`));
        if (!lives) clients[holder]!.respawn();
        return lives;
      }, {timeout: 10_000, interval: 20}).toBe(true);
      await run(`tp ${holder} ${spots[holder]!.join(" ")}`);
    }
    await run("function probe:reset");
    await run(`function probe:${name}_setup`);
    // Hits of the trial before must not shield from this one, nor its respawn.
    await waitTicks(server, 25);
    await run("function probe:zero");
    for (const [index, step] of steps.entries()) {
      if (typeof step === "number") await waitTicks(server, step);
      else if (typeof step === "object") await run(`function probe:${name}_${index}`);
      else if (step === "melee") clients[bot]!.attack(await uuid("@e[tag=mob,limit=1]"));
      else if (step === "melee_peer") clients[bot]!.attack(await uuid(peer));
      else await run(`effect give ${bot} instant_damage 1 0`);
    }
    await waitTicks(server, 4);
    const scores = (await server.dump({scores: true})).scores!;
    const read = (prefix: string): Counts => Object.fromEntries(holders.flatMap(holder => names.flatMap(id => {
      const value = scores.find(o => o.objective === prefix + id)!.scores.find(s => s.participant === holder)!.score;
      return value ? [[`${holder}.${id}`, value]] : [];
    })));
    result[name] = {next: read("next_"), end: read("")};
  }
  return result;
}

it("counts damage in a converted world as Java does", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-damage-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    let java: Result;
    const server = await startScenarioJava(datapack);
    try {
      await loadScenarioDatapack(server, datapack, []);
      await server.exec("function probe:init");
      await server.exec("gamerule spawn_mobs false");
      await server.dump({});
      cpSync(server.worldDirectory, input, {recursive: true});
      java = await withBot(server, bot, undefined, first => withBot(server, peer, undefined, async second => {
        await waitTicks(server, 70);
        await server.exec("tick rate 100");
        return recordTrials(server, {[bot]: first, [peer]: second});
      }));
    } finally { await server.stop(); }
    console.log("JAVA " + JSON.stringify(java));
    const report = convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    // The report names the two criteria that miss hits, both in the saved world and in the function that adds them.
    expect(collectWarnings(report).filter(({code}) => code.includes("CRITERION")).map(({code}) => code).sort()).toEqual([...Array(2).fill("DP_SCORE_CRITERION_PARTIAL"), ...Array(2).fill("SCORE_CRITERION_PARTIAL")]);
    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), `
import { GameMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
const names = ${JSON.stringify(names)}, holders = ${JSON.stringify(holders)}, [bot, peer] = holders, spots = ${JSON.stringify(spots)};
const spot = name => { const [x, y, z] = spots[name]; return {x, y, z}; };
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:damage") return;
 try {
  const dim = world.getDimension("overworld");
  while (!main.session || !dim.isChunkLoaded({x: 14, y: -60, z: 14})) await system.waitTicks(1);
  const {session} = main, {scores} = session.state;
  const call = id => {
   const source = "function " + id;
   const result = session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id, tag: false}}]}});
   if (result.status !== "executed" || !result.core.success && result.core.error !== "no result") throw Error(id + " " + JSON.stringify(result));
  };
  const players = Object.fromEntries(holders.map(name => [name, spawnSimulatedPlayer({dimension: dim, ...spot(name)}, name, GameMode.Survival)]));
  await system.waitTicks(80);
  const health = e => e.getComponent("minecraft:health")?.currentValue ?? 0;
  const trials = {};
  for (const [name, {steps}] of ${JSON.stringify(Object.entries(damageTrials))}) {
   for (const holder of holders) {
    const p = players[holder];
    if (!(health(p) > 0)) { p.respawn(); await system.waitTicks(65); }
    p.teleport(spot(holder));
   }
   call("probe:reset");
   call("probe:" + name + "_setup");
   await system.waitTicks(12);
   call("probe:zero");
   for (const [index, step] of steps.entries()) {
    const [p, other] = [players[bot], players[peer]];
    if (typeof step === "number") await system.waitTicks(step);
    else if (typeof step === "object") call("probe:" + name + "_" + index);
    else if (step === "harm") p.addEffect("instant_damage", 1, {amplifier: 0});
    else {
     const victim = step === "melee" ? dim.getEntities({tags: ["mob"]})[0] : other;
     p.lookAtEntity(victim);
     p.attackEntity(victim);
    }
   }
   await system.waitTicks(3);
   const read = prefix => Object.fromEntries(holders.flatMap(holder => names.flatMap(id => {
    const value = scores.get(holder, prefix + id);
    return value ? [[holder + "." + id, value]] : [];
   })));
   trials[name] = {next: read("next_"), end: read("")};
  }
  console.warn("DAMAGE_TRIALS " + JSON.stringify(trials));
  const saved = main.restoreState({get: key => world.getDynamicProperty(key)}).scores;
  console.warn("DAMAGE_DONE " + JSON.stringify(names.map(name => saved.eventCriteria.get(name))));
 } catch (e) { console.warn("DAMAGE_DONE ERROR " + e + e.stack); }
});
`);
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 31 0 31 damage_probe");
      bds.console("scriptevent probe:damage run");
      const done = await bds.waitForLog(l => l.includes("DAMAGE_DONE"), 150_000, "damage criteria");
      const trials = JSON.parse(bds.log.find(l => l.includes("DAMAGE_TRIALS"))?.split("DAMAGE_TRIALS ")[1] ?? "null") as Result;
      expect(done).not.toContain("ERROR");
      expect(bds.log.filter(l => l.includes("[je2be]") && /stopped|failed/.test(l))).toEqual([]);
      expect(trials).toEqual(withDifferences(java));
      expect(JSON.parse(done.split("DAMAGE_DONE ")[1]!)).toEqual(names.map(name => `minecraft.custom:minecraft.${name}`));
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 400_000);
