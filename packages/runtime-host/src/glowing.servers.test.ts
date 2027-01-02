import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources } from "@je2be/bridge";
import { convertWorld, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { javaTicks } from "../../bridge/src/scenario/run.ts";
import { withBot } from "../../../poc/tellraw-click/java-client.ts";

// #2204: what ends the glowing effect of a player: the death, milk and time, but not leaving the world.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const bot = "GlowBot";
/** Each tries a weaker effect, which succeeds only without the one given before. */
const names = ["first", "dead", "respawned", "rejoined", "milk", "honey"];
const functions: Record<string, string[]> = {
  "probe:init": ["scoreboard objectives add t dummy", ...names.map(name => `scoreboard players set #${name} t -1`)],
  "probe:give": [`effect give ${bot} minecraft:glowing infinite 1 true`],
  "probe:clear": [`effect clear ${bot}`],
  "probe:kill": [`kill ${bot}`],
  ...Object.fromEntries(names.map(name => [`probe:${name}`, [`execute store success score #${name} t run effect give ${bot} minecraft:glowing 60 0 true`]])),
};
type Scores = Record<string, number>;
const scoresOf = async (server: JavaServer): Promise<Scores> => {
  const saved = (await server.dump({scores: true})).scores!.find(({objective}) => objective === "t")!.scores;
  return Object.fromEntries(names.map(name => [name, saved.find(({participant}) => participant === `#${name}`)!.score]));
};
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** A real client dies, respawns and comes back. Carpet's player drinks. */
async function javaScores(input: string): Promise<Scores> {
  const server = await startScenarioJava({functions}), run = (command: string) => server.exec(command);
  let lives: Scores;
  try {
    await loadScenarioDatapack(server, {functions}, []);
    await run("function probe:init");
    await run("gamerule spawn_mobs false");
    await server.dump({});
    cpSync(server.worldDirectory, input, {recursive: true});
    await withBot(server, bot, undefined, async client => {
      await pause(1000);
      for (const name of ["first", "clear", "give", "kill", "dead"]) await run(`function probe:${name}`);
      client.respawn();
      await pause(1000);
      for (const name of ["respawned", "clear", "give"]) await run(`function probe:${name}`);
      if (client.error) throw client.error;
    });
    await pause(500);
    await withBot(server, bot, undefined, async () => { await pause(1000); await run("function probe:rejoined"); });
    lives = await scoresOf(server);
  } finally { await server.stop(); }
  const carpet = await startScenarioJava({functions}, undefined, JavaServer.startCarpet), drink = (command: string) => carpet.exec(command);
  try {
    await drink("fill 5 79 5 16 79 16 stone");
    await carpet.spawnFakePlayer(bot, [8.5, 80, 8.5]);
    await drink(`gamemode survival ${bot}`);
    await drink(`player ${bot} look at 8.5 88 8.5`);
    await drink("tick freeze");
    await loadScenarioDatapack(carpet, {functions}, []);
    await drink("function probe:init");
    for (const [name, item] of [["milk", "milk_bucket"], ["honey", "honey_bottle"]]) {
      await drink("function probe:clear");
      await drink("function probe:give");
      await drink(`item replace entity ${bot} weapon.mainhand with ${item}`);
      await drink(`player ${bot} use continuous`);
      await javaTicks(carpet, 44);
      await drink(`player ${bot} stop`);
      await javaTicks(carpet, 2);
      await drink(`function probe:${name}`);
    }
    const {milk, honey} = await scoresOf(carpet);
    return {...lives, milk: milk!, honey: honey!};
  } finally { await carpet.stop(); }
}

it("ends the glowing effect of a player where Java does (#2204)", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-glowing-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    const java = await javaScores(input);
    console.log("JAVA " + JSON.stringify(java));
    expect(java).toEqual({first: 1, dead: 0, respawned: 1, rejoined: 0, milk: 1, honey: 0});

    convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), `
import { GameMode, ItemStack, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:glow") return;
 try {
  const dim = world.getDimension("overworld"), at = {x: 7.5, y: -60, z: 2.5};
  while (!main.session || !dim.isChunkLoaded(at)) await system.waitTicks(1);
  const {session} = main;
  const call = name => {
   const source = "function probe:" + name;
   const result = session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id: "probe:" + name, tag: false}}]}});
   if (result.status !== "executed" || !result.core.success && result.core.error !== "no result") throw Error(name + " " + JSON.stringify(result));
  };
  const p = spawnSimulatedPlayer({dimension: dim, ...at}, "${bot}", GameMode.Survival);
  await system.waitTicks(20);
  for (const name of ["first", "clear", "give"]) call(name);
  await system.waitTicks(3);
  call("kill");
  call("dead");
  await system.waitTicks(10);
  p.respawn();
  await system.waitTicks(20);
  for (const name of ["respawned", "clear", "give"]) call(name);
  await system.waitTicks(3);
  const saved = p.getDynamicProperty("je2be:glowing");
  for (const [name, item] of [["milk", "milk_bucket"], ["honey", "honey_bottle"]]) {
   call("clear"); call("give");
   p.setItem(new ItemStack(item), 0, true);
   await system.waitTicks(2);
   p.useItemInSlot(0);
   await system.waitTicks(50);
   p.stopUsingItem();
   call(name);
  }
  const {scores} = session.state;
  console.warn("GLOW_RESULT " + JSON.stringify({saved, scores: Object.fromEntries(${JSON.stringify(names)}.map(name => [name, scores.get("#" + name, "t")]))}));
 } catch (e) { console.warn("GLOW_ERROR " + e + e.stack); }
});
`);
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 31 0 31 glow_probe");
      bds.console("scriptevent probe:glow run");
      const line = await bds.waitForLog(l => /GLOW_(RESULT|ERROR)/.test(l), 60_000, "glowing players");
      expect(line).not.toContain("GLOW_ERROR");
      const actual = JSON.parse(line.split("GLOW_RESULT ")[1]!) as {saved: string; scores: Scores};
      console.log("BDS " + JSON.stringify(actual));
      expect(bds.log.filter(l => l.includes("[je2be]") && /stopped|failed/.test(l))).toEqual([]);
      // A simulated player who comes back is another player to BDS, without what was saved. So only what is saved is compared here.
      expect(actual.saved).toBe("[[1,-1,false]]");
      expect(actual.scores).toEqual({...java, rejoined: -1});
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
