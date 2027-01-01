import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths, rewriteResources } from "@je2be/bridge";
import { collectWarnings, convertWorld, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { withBot } from "../../../poc/tellraw-click/java-client.ts";

// #2052: the criteria that show a player's state change at the same point of a tick, and to the same values, as in Java.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const bot = "StateBot";
/** `late` is added while the player is online. The others are in the saved world. */
const criteria = {health: "health", food: "food", level: "level", armor: "armor", late: "health"};
const names = Object.keys(criteria);
/** Each reader appends the scores that changed since the last reader. */
const read = (phase: string) => names.map(name => `execute if score ${bot} ${name} = ${bot} ${name} unless score ${bot} ${name} = ${bot} old_${name} run function probe:note_${name}_${phase}`);
const notes = Object.fromEntries(names.flatMap(name => ["tick", "schedule", "block", "line"].map(phase => [`probe:note_${name}_${phase}`, [
  `data modify storage probe:seen trace append value {at:"${name}:${phase}",value:0}`,
  `execute store result storage probe:seen trace[-1].value int 1 run scoreboard players get ${bot} ${name}`,
  `scoreboard players operation ${bot} old_${name} = ${bot} ${name}`,
]])));

/** What a function does, and what the test does besides it. */
type Trial = {commands?: string[]; from?: "tick" | "block"; act?: "respawn";
  /** Keep only the first change, for what goes on at a pace of its own. */ first?: true;
  /** What stops it, so that it does not change a score after the next trial has started. */ stop?: string};
const trials: Record<string, Trial> = {
  damage: {commands: [`damage ${bot} 3`]},
  half: {commands: [`damage ${bot} 0.5`]},
  damage_block: {commands: [`damage ${bot} 0.6`], from: "block"},
  absorb: {commands: [`effect give ${bot} absorption 60 0`]},
  absorb_hit: {commands: [`damage ${bot} 1.5`]},
  absorb_again: {commands: [`effect give ${bot} absorption 90 0`]},
  // Bedrock absorbs more than Java after this, so the next hit takes a new effect.
  absorb_end: {commands: [`effect clear ${bot} absorption`]},
  absorb_anew: {commands: [`effect give ${bot} absorption 60 0`]},
  absorb_break: {commands: [`damage ${bot} 6`]},
  heal: {commands: [`effect give ${bot} instant_health 1 4`]},
  max_health: {commands: [`attribute ${bot} max_health base set 10`]},
  max_health_back: {commands: [`attribute ${bot} max_health base set 20`]},
  add_objective: {commands: [`scoreboard objectives add late ${criteria.late}`]},
  after_add: {commands: [`damage ${bot} 2`]},
  levels: {commands: [`experience add ${bot} 3 levels`]},
  points: {commands: [`experience add ${bot} 40 points`]},
  fewer_points: {commands: [`experience add ${bot} -30 points`]},
  chestplate: {commands: [`item replace entity ${bot} armor.chest with iron_chestplate`]},
  helmet_block: {commands: [`item replace entity ${bot} armor.head with diamond_helmet`], from: "block"},
  armor: {commands: [`attribute ${bot} armor base set 2.5`]},
  armor_back: {commands: [`attribute ${bot} armor base set 0`, `item replace entity ${bot} armor.chest with air`]},
  // Java refuses to write these scores.
  refused: {commands: [
    `scoreboard players set ${bot} health 5`, `scoreboard players add ${bot} food 1`, `scoreboard players remove @a level 1`,
    `scoreboard players operation ${bot} armor = ${bot} health`, `scoreboard players set #fake armor 1`,
    `execute store success score #refused t run scoreboard players set ${bot} health 5`,
    `scoreboard players operation #copy t = ${bot} health`, `scoreboard players operation #none t = #nobody health`]},
  hunger: {commands: [`effect give ${bot} hunger 60 120`], first: true, stop: `effect clear ${bot} hunger`},
  fed: {commands: [`effect give ${bot} saturation 1 19`]},
  // A reset score comes back with the next change only.
  reset: {commands: [`scoreboard players reset ${bot} health`, `scoreboard players reset ${bot} food`, `scoreboard players reset ${bot} old_food`]},
  after_reset: {commands: [`damage ${bot} 1`]},
  kill: {commands: [`kill ${bot}`]},
  respawn: {act: "respawn"},
};
const order = Object.keys(trials);
const dispatch = (from: string) => order.filter(name => trials[name]!.commands && (trials[name]!.from ?? "tick") === from)
  .map(name => `execute if score #act t matches ${order.indexOf(name) + 1} run function probe:act_${name}`);
const functions: Record<string, string[]> = {
  ...notes,
  "probe:init": ["scoreboard objectives add t dummy", "scoreboard players set #act t 0", "data modify storage probe:seen trace set value []",
    ...Object.entries(criteria).flatMap(([name, criterion]) => [...(name === "late" ? [] : [`scoreboard objectives add ${name} ${criterion}`]), `scoreboard objectives add old_${name} dummy`])],
  "probe:tick": [...read("tick"), "schedule function probe:sched 1t", ...dispatch("tick")],
  "probe:sched": read("schedule"),
  "probe:block": [...read("block"), ...dispatch("block")],
};
for (const [index, name] of order.entries()) {
  const {commands, stop} = trials[name]!;
  if (stop) functions[`probe:stop_${name}`] = [stop];
  functions[`probe:arm_${name}`] = ["data modify storage probe:seen trace set value []", `scoreboard players set #act t ${commands ? index + 1 : 0}`];
  if (commands) functions[`probe:act_${name}`] = ["scoreboard players set #act t 0", ...commands, ...read("line")];
}
const datapack = {functions, functionTags: {"minecraft:tick": {values: ["probe:tick"]}}};
const stand = [7.5, -60, 2.5] as const;
type Trace = string[];
type Result = {traces: Record<string, Trace>; scores: Record<string, number>};
const holders = ["#refused", "#copy", "#none"];
const expected: Record<string, Trace> = {
  join: ["health:tick 20", "food:tick 20", "level:tick 0", "armor:tick 0"],
  damage: ["health:tick 17"], half: [], damage_block: ["health:tick 16"],
  absorb: ["health:tick 20"], absorb_hit: ["health:tick 19"], absorb_again: ["health:tick 20"], absorb_end: ["health:tick 16"], absorb_anew: ["health:tick 20"], absorb_break: ["health:tick 14"],
  heal: ["health:tick 20"], max_health: ["health:tick 10"], max_health_back: [],
  add_objective: [], after_add: ["health:tick 8", "late:tick 8"],
  levels: ["level:tick 3"], points: ["level:tick 5"], fewer_points: ["level:tick 3"],
  chestplate: ["armor:tick 6"], helmet_block: ["armor:tick 9"], armor: ["armor:tick 11"], armor_back: ["armor:tick 3"],
  refused: [], hunger: ["food:tick 19"], fed: ["food:tick 20"], reset: [], after_reset: ["health:tick 7", "late:tick 7"],
  kill: ["health:tick 0", "armor:tick 0", "late:tick 0"], respawn: ["health:tick 20", "food:tick 20", "level:tick 0", "late:tick 20"],
  rejoin: ["health:tick 20"],
};

it("writes a player's health, food, level and armor where Java does", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-player-criteria-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    const server = await startScenarioJava(datapack);
    const java: Result = {traces: {}, scores: {}};
    try {
      const run = (command: string) => server.exec(command);
      await loadScenarioDatapack(server, {functions}, []);
      await run("function probe:init");
      await run("gamerule natural_health_regeneration false");
      // A mob that spawns by itself attacks the player (#2177). The rule is saved, so the converted world keeps it.
      await run("gamerule spawn_mobs false");
      await run("kill @e[type=!player]");
      expect(await run("gamerule spawn_mobs")).toContain("currently set to false");
      await run('setblock 14 -60 14 repeating_command_block{auto:1b,Command:"function probe:block"}');
      // The tick tag starts after the world is saved, in Java and in the copy to convert.
      await loadScenarioDatapack(server, datapack, []);
      await server.dump({});
      cpSync(server.worldDirectory, input, {recursive: true});
      const pause = () => new Promise(resolve => setTimeout(resolve, 700));
      const note = async (name: string, first = false) => {
        await pause();
        if (first) await new Promise(resolve => setTimeout(resolve, 3500));
        const {trace} = (await server.dump({storage: true})).storage!["probe:seen"] as {trace: {at: string; value: number}[]};
        java.traces[name] = trace.map(({at, value}) => `${at} ${value}`).slice(0, first ? 1 : undefined);
      };
      await withBot(server, bot, undefined, async client => {
        await note("join");
        await run(`tp ${bot} ${stand.join(" ")} 0 0`);
        // A player who has just joined takes no damage.
        await new Promise(resolve => setTimeout(resolve, 3000));
        for (const [name, {act, first, stop}] of Object.entries(trials)) {
          await run(`function probe:arm_${name}`);
          if (act === "respawn") {
            // The player must not pick up the experience it dropped.
            await run("kill @e[type=experience_orb]");
            client.respawn();
          }
          await note(name, first);
          if (stop) {
            await run(`function probe:stop_${name}`);
            await pause();
          }
          if (client.error) throw client.error;
        }
        const saved = (await server.dump({scores: true})).scores!.find(({objective}) => objective === "t")!.scores;
        for (const holder of holders) java.scores[holder] = saved.find(({participant}) => participant === holder)!.score;
      });
      await run("function probe:arm_respawn");
      await run(`scoreboard players reset ${bot} health`);
      await run(`scoreboard players reset ${bot} old_health`);
      await withBot(server, bot, undefined, () => note("rejoin"));
    } finally { await server.stop(); }
    console.log("JAVA " + JSON.stringify(java));
    expect(java).toEqual({traces: expected, scores: {"#refused": 0, "#copy": 8, "#none": 0}});

    const report = convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(collectWarnings(report).filter(({code}) => code.includes("CRITERION"))).toEqual([]);
    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), `
import { GameMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:state") return;
 try {
  const dim = world.getDimension("overworld");
  while (!main.session || !dim.isChunkLoaded({x: 14, y: -60, z: 14})) await system.waitTicks(1);
  const {session} = main, {scores, storage} = session.state, traces = {};
  // What hurt the player in each trial, to explain a trace that differs.
  const hurts = [];
  let trial = "join";
  world.afterEvents.entityHurt.subscribe(({hurtEntity, damage, damageSource: {cause, damagingEntity}}) => {
   if (hurtEntity.typeId === "minecraft:player") hurts.push({trial, damage, cause, by: damagingEntity?.isValid ? damagingEntity.typeId : undefined});
  });
  const call = id => {
   const source = "function " + id;
   const result = session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id, tag: false}}]}});
   if (result.status !== "executed" || !result.core.success && result.core.error !== "no result") throw Error(id + " " + JSON.stringify(result));
  };
  const note = name => { traces[name] = storage.get("probe:seen").value.get("trace").value.map(({value}) => value.get("at").value + " " + value.get("value").value); };
  const join = () => spawnSimulatedPlayer({dimension: dim, x: ${stand[0]}, y: ${stand[1]}, z: ${stand[2]}}, "${bot}", GameMode.Survival);
  let p = join();
  await system.waitTicks(30);
  note("join");
  await system.waitTicks(40);
  for (const [name, {act, first, stop}] of ${JSON.stringify(Object.entries(trials))}) {
   trial = name;
   call("probe:arm_" + name);
   if (act === "respawn") { dim.runCommand("kill @e[type=xp_orb]"); p.respawn(); for (let i = 0; i < 5; i++) { dim.runCommand("kill @e[type=xp_orb]"); await system.waitTicks(1); } }
   await system.waitTicks(first ? 84 : 14);
   note(name);
   if (first) traces[name].length = 1;
   if (stop) { call("probe:stop_" + name); await system.waitTicks(14); }
  }
  const values = Object.fromEntries(${JSON.stringify(holders)}.map(holder => [holder, scores.get(holder, "t")]));
  const projected = Object.fromEntries(${JSON.stringify(names)}.map(name => [name, world.scoreboard.getObjective(name).getScore(p)]));
  const saved = main.restoreState({get: key => world.getDynamicProperty(key)}).scores;
  call("probe:arm_respawn");
  p.disconnect();
  await system.waitTicks(20);
  scores.reset("${bot}", "health"); scores.reset("${bot}", "old_health");
  p = join();
  await system.waitTicks(30);
  note("rejoin");
  console.warn("STATE_RESULT " + JSON.stringify({result: {traces, scores: values}, hurts, mobSpawning: world.gameRules.doMobSpawning, projected, criteria: ${JSON.stringify(names)}.map(name => saved.eventCriteria.get(name))}));
 } catch (e) { console.warn("STATE_ERROR " + e + e.stack); }
});
`);
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 31 0 31 state_probe");
      bds.console("scriptevent probe:state run");
      const line = await bds.waitForLog(l => /STATE_(RESULT|ERROR)/.test(l), 90_000, "player criteria");
      expect(line).not.toContain("STATE_ERROR");
      const actual = JSON.parse(line.split("STATE_RESULT ")[1]!) as {result: Result; mobSpawning: boolean; projected: Record<string, number>; criteria: string[]};
      console.log("BDS " + JSON.stringify(actual));
      expect(bds.log.filter(l => l.includes("[je2be]") && /stopped|failed/.test(l))).toEqual([]);
      expect(actual.mobSpawning).toBe(false);
      expect(actual.result).toEqual(java);
      expect(actual.projected).toEqual({health: 20, food: 20, level: 0, armor: 0, late: 20});
      expect(actual.criteria).toEqual(Object.values(criteria));
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
