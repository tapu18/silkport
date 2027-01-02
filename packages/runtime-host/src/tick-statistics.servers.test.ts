import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths, rewriteResources } from "@je2be/bridge";
import { collectWarnings, convertWorld, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { withBot, type ClickClient } from "../../../poc/tellraw-click/java-client.ts";

import { jumpAt, jumpBlocks, jumpTrials, HELD_TICKS } from "../../../poc/score-statistics/trials.ts";

// #2183: what each tick, sleep and death add to the statistics that the runtime counts by reading the players.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const bot = "TickBot";
const criteria = {
  world: "total_world_time", death: "time_since_death", rest: "time_since_rest", bed: "sleep_in_bed", straw: "sleep_in_straw_bed", jump: "jump",
};
const names = Object.keys(criteria) as (keyof typeof criteria)[];
const stand = [7.5, -60, 2.5] as const, foot = [7, -60, 4] as const;

const acts: Record<string, string[]> = {
  kill: [`kill ${bot}`],
  damage: [`damage ${bot} 1000`],
  end: [`execute in minecraft:the_end run tp ${bot} 500.5 100 500.5`],
  kill_reset: [...["death", "rest"].map(name => `scoreboard players reset ${bot} ${name}`), `kill ${bot}`],
  reset: names.map(name => `scoreboard players reset ${bot} ${name}`),
  back: [`execute in minecraft:overworld run tp ${bot} ${stand.join(" ")}`],
};
const order = Object.keys(acts);
const LINE = 1, BLOCK = 2;
const reader = (kind: number) => ["data modify storage probe:seen trace append value {}", `data modify storage probe:seen trace[-1].kind set value ${kind}`,
  ...names.map(name => `execute if score ${bot} ${name} = ${bot} ${name} store result storage probe:seen trace[-1].${name} int 1 run scoreboard players get ${bot} ${name}`)];
const functions: Record<string, string[]> = {
  "probe:init": ["scoreboard objectives add t dummy", "scoreboard players set #on t 0", "scoreboard players set #act t 0", "data modify storage probe:seen trace set value []",
    ...names.map(name => `scoreboard objectives add ${name} minecraft.custom:minecraft.${criteria[name]}`)],
  "probe:note": reader(0), "probe:note_line": reader(LINE), "probe:note_block": reader(BLOCK),
  "probe:tick": ["execute if score #on t matches 1.. run function probe:note", ...order.map((name, i) => `execute if score #act t matches ${i + 1} run function probe:act_${name}`)],
  "probe:block": ["execute if score #on t matches 2 run function probe:note_block"],
  "probe:arm": ["data modify storage probe:seen trace set value []", ...names.map(name => `scoreboard players set ${bot} ${name} 100`), "scoreboard players set #on t 1"],
  "probe:arm_block": ["function probe:arm", "scoreboard players set #on t 2"],
  "probe:arm_unset": ["data modify storage probe:seen trace set value []", "scoreboard players set #on t 1", "function probe:do_reset"],
  "probe:stop": ["scoreboard players set #on t 0"],
  "probe:rest50": [`scoreboard players set ${bot} rest 50`],
};
for (const [i, name] of order.entries()) {
  functions[`probe:act_${name}`] = ["scoreboard players set #act t 0", ...acts[name]!, "function probe:note_line"];
  functions[`probe:do_${name}`] = [`scoreboard players set #act t ${i + 1}`];
}
const datapack = {functions, functionTags: {"minecraft:tick": {values: ["probe:tick"]}}};
type Note = Partial<Record<keyof typeof criteria, number>> & {kind: number};

/** How the scores change from one reader to the next: `+` for one more, `=` for no change, `-` for no score, and the value otherwise. Repeats are left out. */
function steps(trace: Note[]): string[] {
  const all = trace.slice(1).map((now, i) => ["", "line ", "block "][now.kind]! + names.map(name => {
    const before = trace[i]![name], score = now[name];
    return name + (score === undefined ? "-" : score === before ? "=" : before !== undefined && score === before + 1 ? "+" : score);
  }).join(" "));
  return trace.some(({kind}) => kind === BLOCK) ? [...new Set(all)].sort() : all.filter((text, i) => text !== all[i - 1]);
}
type Traces = Record<string, string[]>;

const counting = "world+ death+ rest+ bed= straw= jump=", fresh = "world+ death+ rest+ bed- straw- jump-", first = "world1 death1 rest1 bed- straw- jump-";
const unset = "world- death- rest- bed- straw- jump-";
const asleep = "world+ death+ rest= bed= straw= jump=", dead = "world+ death= rest+ bed= straw= jump=";
const expected: Traces = {
  join: [`line ${unset}`, unset, first, fresh],
  unset: [`line ${unset}`, first, fresh],
  // A command block reads the scores of the tick tag before it.
  block: ["block world= death= rest= bed= straw= jump=", counting],
  sleep_day: [counting],
  sleep: [counting, "world+ death+ rest0 bed+ straw= jump=", asleep, counting],
  sleep_unset: [`line ${unset}`, first, fresh, "world+ death+ rest0 bed1 straw- jump-", "world+ death+ rest= bed= straw- jump-", "world+ death+ rest+ bed= straw- jump-"],
  straw: [counting, "world+ death+ rest0 bed= straw+ jump=", asleep, counting],
  sleep_set: [counting, "world+ death+ rest0 bed+ straw= jump=", asleep, "world+ death+ rest50 bed= straw= jump=", asleep, counting],
  sleep_night: [counting, "world+ death+ rest0 bed+ straw= jump=", asleep, counting],
  kill: [counting, "line world= death0 rest0 bed= straw= jump=", dead, counting],
  damage: [counting, "line world= death0 rest0 bed= straw= jump=", dead, counting],
  kill_reset: [counting, "line world= death0 rest0 bed= straw= jump=", dead, counting],
  // No command kills here. The player has one more tick before the tick tag.
  mob: [counting, "world+ death0 rest1 bed= straw= jump=", dead, counting],
  wither: [counting, "world+ death0 rest1 bed= straw= jump=", dead, counting],
  dimension: [counting, "line world= death= rest= bed= straw= jump=", counting, "line world= death= rest= bed= straw= jump=", counting],
  spectator: [counting],
  rejoin: [counting, "world= death= rest= bed= straw= jump=", counting],
};
/** The server counts a move that leaves the ground upward, whatever lifts the player. */
const moves: Traces = {
  leave_ground: [counting, "world+ death+ rest+ bed= straw= jump+", counting], step: [counting],
  leave_ground_water: [counting, "world+ death+ rest+ bed= straw= jump+", counting],
  leave_ground_levitation: [counting, "world+ death+ rest+ bed= straw= jump+", counting],
};

async function recordJava(input: string): Promise<Traces> {
  const server = await startScenarioJava(datapack), traces: Traces = {};
  try {
    const run = (command: string) => server.exec(command), call = (id: string) => run(`function probe:${id}`), ticks = (n: number) => server.waitGameTicks(n);
    await loadScenarioDatapack(server, {functions}, []);
    await call("init");
    for (const rule of ["natural_health_regeneration", "spawn_mobs", "advance_weather"]) await run(`gamerule ${rule} false`);
    await run("kill @e[type=!player]");
    await run('setblock 14 -60 14 repeating_command_block{auto:1b,Command:"function probe:block"}');
    // The tick tag starts after the world is saved, in Java and in the copy to convert.
    await loadScenarioDatapack(server, datapack, []);
    await server.dump({});
    cpSync(server.worldDirectory, input, {recursive: true});
    const note = async (name: string) => {
      await call("stop");
      traces[name] = steps(((await server.dump({storage: true})).storage!["probe:seen"] as {trace: Note[]}).trace);
    };
    const bed = async (id: string) => { for (const [z, part] of [[4, "foot"], [5, "head"]]) await run(`setblock 7 -60 ${z} ${id}[facing=south,part=${part}]`); };
    const noBed = async () => { await run("setblock 7 -60 4 air"); await ticks(5); await run("setblock 7 -60 5 air"); };
    await call("arm_unset");
    await ticks(5);
    await withBot(server, bot, undefined, async client => {
      const trial = async (name: string, work: () => Promise<unknown>, arm = "arm") => {
        await run(`tp ${bot} ${stand.join(" ")} 0 0`);
        await ticks(3);
        await call(arm);
        await ticks(5);
        await work();
        await note(name);
        if (client.error) throw client.error;
      };
      const sleep = (n: number) => { client.useItemOn(foot, 1); return ticks(n); };
      const respawn = async () => { await ticks(15); client.respawn(); await ticks(10); };
      await ticks(10);
      await note("join");
      // A player who has just joined or respawned takes no damage.
      await ticks(70);
      await trial("unset", () => ticks(5), "arm_unset");
      await trial("block", () => ticks(5), "arm_block");
      await run("time set noon");
      await bed("red_bed");
      await trial("sleep_day", () => sleep(10));
      for (const [name, id, arm] of [["sleep", "red_bed", "arm"], ["sleep_unset", "red_bed", "arm_unset"], ["straw", "straw_bed", "arm"]] as const) {
        await run("time set midnight");
        await bed(id);
        await trial(name, async () => { await sleep(20); await noBed(); }, arm);
      }
      await run("time set midnight");
      await bed("red_bed");
      await trial("sleep_set", async () => { await sleep(20); await call("rest50"); await ticks(10); await noBed(); });
      await run("time set midnight");
      await bed("red_bed");
      await trial("sleep_night", () => sleep(130));
      await run("time set noon");
      for (const name of ["kill", "damage", "kill_reset"]) { await trial(name, async () => { await call(`do_${name}`); await respawn(); }); await ticks(65); }
      for (const [name, command] of [["mob", `summon evoker_fangs ${stand.join(" ")}`], ["wither", `effect give ${bot} wither 60 2`]] as const) {
        await run(`damage ${bot} 19`);
        await trial(name, async () => { await run(command); await ticks(30); await respawn(); });
        await ticks(65);
      }
      await trial("dimension", async () => { for (const way of ["end", "back"]) { await call(`do_${way}`); await ticks(15); } });
      await run(`gamemode spectator ${bot}`);
      await trial("spectator", () => ticks(5));
      await run(`gamemode survival ${bot}`);
      const [x, y, z] = stand;
      const move = async (height: number, ground = false) => {
        for (const [dy, on] of [[0, true], [height, ground], [0, true]] as const) { client.move([x, y + dy, z], on); await ticks(3); }
      };
      await trial("leave_ground", () => move(0.42));
      await trial("step", () => move(0.5, true));
      await run("fill 7 -60 2 7 -58 2 water");
      await trial("leave_ground_water", () => move(0.04));
      await run("fill 7 -60 2 7 -58 2 air");
      await run(`effect give ${bot} levitation 10 1`);
      await trial("leave_ground_levitation", () => move(0.1));
      await run(`effect clear ${bot}`);
      await call("arm");
      await ticks(5);
    });
    await ticks(20);
    await withBot(server, bot, undefined, async () => { await ticks(10); await note("rejoin"); });
  } finally { await server.stop(); }
  return traces;
}

const probe = `
import { BlockPermutation, Direction, GameMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:ticks") return;
 try {
  const dim = world.getDimension("overworld"), ticks = n => system.waitTicks(n);
  while (!main.session || !dim.isChunkLoaded({x: 14, y: -60, z: 14}) || !dim.isChunkLoaded({x: 47, y: -60, z: 24})) await ticks(1);
  const {session} = main, {scores, storage} = session.state, traces = {};
  const call = name => {
   const id = "probe:" + name, source = "function " + id;
   const result = session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id, tag: false}}]}});
   if (result.status !== "executed" || !result.core.success && result.core.error !== "no result") throw Error(id + " " + JSON.stringify(result));
  };
  const note = name => {
   call("stop");
   traces[name] = storage.get("probe:seen").value.get("trace").value.map(({value}) => Object.fromEntries([...value].map(([key, tag]) => [key, tag.value])));
  };
  const at = {x: ${stand[0]}, y: ${stand[1]}, z: ${stand[2]}}, foot = {x: ${foot[0]}, y: ${foot[1]}, z: ${foot[2]}};
  const join = () => spawnSimulatedPlayer({dimension: dim, ...at}, "${bot}", GameMode.Survival);
  call("arm_unset");
  await ticks(5);
  let p = join();
  const trial = async (name, work, arm = "arm") => { p.teleport(at); await ticks(3); call(arm); await ticks(5); await work(); note(name); };
  const bed = type => {
   // \`setblock\` refuses the head next to a foot.
   const facing = type === "bed" ? {direction: 0} : {"minecraft:cardinal_direction": "south"};
   for (const z of [4, 5]) dim.runCommand("setblock 7 -60 " + z + " air");
   for (const [z, head] of [[4, false], [5, true]]) dim.setBlockPermutation({x: 7, y: -60, z}, BlockPermutation.resolve("minecraft:" + type, {...facing, head_piece_bit: head}));
   for (const z of [4, 5]) if (dim.getBlock({x: 7, y: -60, z}).typeId !== "minecraft:" + type) throw Error("no bed at " + z);
  };
  const noBed = async () => { dim.runCommand("setblock 7 -60 4 air"); await ticks(5); dim.runCommand("setblock 7 -60 5 air"); };
  const sleep = async n => { p.interactWithBlock(foot, Direction.Up); await ticks(n); };
  const respawn = async () => { await ticks(15); p.respawn(); await ticks(10); };
  await ticks(20);
  note("join");
  await ticks(70);
  await trial("unset", () => ticks(5), "arm_unset");
  await trial("block", () => ticks(5), "arm_block");
  dim.runCommand("time set noon");
  bed("bed");
  await trial("sleep_day", () => sleep(10));
  for (const [name, type, arm] of [["sleep", "bed", "arm"], ["sleep_unset", "bed", "arm_unset"], ["straw", "straw_bed", "arm"]]) {
   dim.runCommand("time set midnight");
   bed(type);
   await trial(name, async () => { await sleep(20); await noBed(); }, arm);
  }
  dim.runCommand("time set midnight");
  bed("bed");
  await trial("sleep_set", async () => { await sleep(20); call("rest50"); await ticks(10); await noBed(); });
  dim.runCommand("time set midnight");
  bed("bed");
  await trial("sleep_night", () => sleep(130));
  dim.runCommand("time set noon");
  for (const name of ["kill", "damage", "kill_reset"]) { await trial(name, async () => { call("do_" + name); await respawn(); }); await ticks(65); }
  await trial("mob", async () => { p.applyDamage(1000, {cause: "entityAttack"}); await respawn(); });
  await ticks(65);
  p.applyDamage(19);
  await trial("wither", async () => { p.addEffect("wither", 1200, {amplifier: 2}); await ticks(30); await respawn(); });
  await ticks(65);
  await trial("dimension", async () => { for (const way of ["end", "back"]) { call("do_" + way); await ticks(15); } });
  p.setGameMode(GameMode.Spectator);
  await trial("spectator", () => ticks(5));
  p.setGameMode(GameMode.Survival);
  p.teleport(at);
  await ticks(3);
  call("arm");
  await ticks(5);
  p.disconnect();
  await ticks(20);
  p = join();
  await ticks(10);
  note("rejoin");

  // The jumps recorded with Carpet (poc/score-statistics).
  for (const block of ${JSON.stringify(jumpBlocks().map(block => block.replace("SLIME", "slime").replace("SLAB", "oak_slab")))}) if (!dim.runCommand(block).successCount) throw Error("not placed: " + block);
  const places = ${JSON.stringify(Object.fromEntries(jumpTrials.map(name => [name, jumpAt(name)])))}, J = {};
  const place = (name, height = 0) => { const [x, y, z] = places[name]; J[name].teleport({x, y: y + height, z}); };
  for (const [name, [x, y, z]] of Object.entries(places)) J[name] = spawnSimulatedPlayer({dimension: dim, x, y, z}, "jump " + name, name === "creative" ? GameMode.Creative : GameMode.Survival);
  await ticks(5);
  for (const name in J) place(name);
  await ticks(30);
  place("drop", 3);
  place("slime", 6);
  J.jump_boost.addEffect("jump_boost", 20000, {amplifier: 2});
  J.levitation.addEffect("levitation", 20, {amplifier: 5});
  J.step_up.move(0, 1);
  for (const name of ["once", "three", "low_ceiling", "jump_boost", "creative"]) J[name].jump();
  for (let tick = 0; tick < ${HELD_TICKS}; tick++) {
   J.held.jump();
   J.water.jump();
   if (tick === 20 || tick === 40) J.three.jump();
   await ticks(1);
  }
  J.step_up.stopMoving();
  await ticks(60);
  const jumps = Object.fromEntries(Object.keys(J).map(name => [name, scores.get("jump " + name, "jump") ?? 0]));
  const saved = main.restoreState({get: key => world.getDynamicProperty(key)}).scores;
  console.warn("TICKS_RESULT " + JSON.stringify({traces, jumps, criteria: ${JSON.stringify(names)}.map(name => saved.eventCriteria.get(name)), projected: world.scoreboard.getObjective("world").getScore(p) === scores.get("${bot}", "world")}));
 } catch (e) { console.warn("TICKS_ERROR " + e + e.stack); }
});
`;

it("counts ticks, sleep, deaths and jumps as Java does", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-tick-statistics-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    const java = await recordJava(input);
    console.log("JAVA " + JSON.stringify(java));
    expect(java).toEqual({...expected, ...moves});

    const report = convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(collectWarnings(report).filter(({code}) => code.includes("CRITERION"))).toEqual([]);
    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), probe);
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 63 0 31 tick_probe");
      bds.console("scriptevent probe:ticks run");
      const line = await bds.waitForLog(l => /TICKS_(RESULT|ERROR)/.test(l), 180_000, "tick statistics");
      expect(line).not.toContain("TICKS_ERROR");
      const actual = JSON.parse(line.split("TICKS_RESULT ")[1]!) as {traces: Record<string, Note[]>; jumps: Record<string, number>; criteria: string[]; projected: boolean};
      const traces = Object.fromEntries(Object.entries(actual.traces).map(([name, trace]) => [name, steps(trace)]));
      console.log("BDS " + JSON.stringify({...actual, traces}));
      expect(bds.log.filter(l => l.includes("[je2be]") && /stopped|failed/.test(l))).toEqual([]);
      expect(traces).toEqual(expected);
      const {players} = JSON.parse(readFileSync(new URL("../../../poc/score-statistics/results.java.json", import.meta.url), "utf8")) as {players: Record<string, {jump?: number}>};
      expect(actual.jumps).toEqual(Object.fromEntries(jumpTrials.map(name => [name, players[`jump ${name}`]!.jump ?? 0])));
      expect(actual.criteria).toEqual(names.map(name => `minecraft.custom:minecraft.${criteria[name]}`));
      expect(actual.projected).toBe(true);
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 400_000);
