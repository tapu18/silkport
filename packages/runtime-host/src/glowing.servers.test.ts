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
const scoresOf = async (server: JavaServer, names: readonly string[]): Promise<Scores> => {
  const saved = (await server.dump({scores: true})).scores!.find(({objective}) => objective === "t")!.scores;
  return Object.fromEntries(names.map(name => [name, saved.find(({participant}) => participant === `#${name}`)!.score]));
};
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Converts the saved world and runs `body` in it, where `call` runs a function of the datapack. Gives what `body` reports as `result`. */
async function inBedrock<T>(work: string, input: string, body: string): Promise<T> {
  const converted = join(work, "converted");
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
  const scoresOf = names => Object.fromEntries(names.map(name => [name, session.state.scores.get("#" + name, "t")]));
  let result;
${body}
  console.warn("GLOW_RESULT " + JSON.stringify(result));
 } catch (e) { console.warn("GLOW_ERROR " + e + e.stack); }
});
`);
  const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
  try {
    await bds.exec("tickingarea add 0 0 0 31 0 31 glow_probe");
    bds.console("scriptevent probe:glow run");
    const line = await bds.waitForLog(l => /GLOW_(RESULT|ERROR)/.test(l), 60_000, "glowing");
    expect(line).not.toContain("GLOW_ERROR");
    expect(bds.log.filter(l => l.includes("[je2be]") && /stopped|failed/.test(l))).toEqual([]);
    const result = JSON.parse(line.split("GLOW_RESULT ")[1]!) as T;
    console.log("BDS " + JSON.stringify(result));
    return result;
  } finally { await bds.stop(); }
}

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
    lives = await scoresOf(server, names);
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
    const {milk, honey} = await scoresOf(carpet, names);
    return {...lives, milk: milk!, honey: honey!};
  } finally { await carpet.stop(); }
}

it("ends the glowing effect of a player where Java does (#2204)", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-glowing-"));
  try {
    const input = join(work, "java");
    const java = await javaScores(input);
    console.log("JAVA " + JSON.stringify(java));
    expect(java).toEqual({first: 1, dead: 0, respawned: 1, rejoined: 0, milk: 1, honey: 0});

    const actual = await inBedrock<{saved: string; scores: Scores}>(work, input, `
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
  result = {saved, scores: scoresOf(${JSON.stringify(names)})};`);
    // A simulated player who comes back is another player to BDS, without what was saved. So only what is saved is compared here.
    // poc/glowing-rejoin/client.ts compares it with a real client (#2256).
    expect(actual.saved).toBe("[[1,-1,false]]");
    expect(actual.scores).toEqual({...java, rejoined: -1});
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);

// #2256: a totem of undying, what a mob turns into, and chunks where entities do not tick.
const kinds: Record<string, string> = {
  plain: "@e[type=cow,tag=plain]", totem: "@e[type=skeleton]", pig: "@e[type=zombified_piglin]", villager: "@e[type=witch]", slime: "@e[type=slime]", cube: "@e[type=sulfur_cube]",
};
const places: Record<string, number> = {inside: 56, next: 72};
/** Fails while a stronger effect acts. It is over before the effect below could come back. */
const weaker = (name: string, selector: string) => `execute store success score #${name} t run effect give ${selector} minecraft:glowing 1 0 true`;
const cleared = (name: string, selector: string) => `execute store success score #${name} t run effect clear ${selector} minecraft:glowing`;
const moveNames = [...Object.keys(kinds).flatMap(kind => [`${kind}_acts`, `${kind}_below`]), "drowned_acts", "totem_same", "player_same", ...Object.keys(places)];
const moveFunctions: Record<string, string[]> = {
  "probe:init": ["scoreboard objectives add t dummy", ...moveNames.map(name => `scoreboard players set #${name} t -1`)],
  // A mob that walks out of the loaded area would stop there with its effects. The zombie has to stay in the water.
  "probe:drown": ["fill 0 -61 0 31 -57 31 minecraft:glass outline", "fill 1 -61 25 5 -57 29 minecraft:glass", "fill 2 -60 26 4 -58 28 minecraft:water", "summon zombie 3.5 -60 27.5", "effect give @e[type=zombie] minecraft:glowing 60 2 true"],
  "probe:drowned": [weaker("drowned_acts", "@e[type=drowned]")],
  "probe:still": Object.entries(places).map(([name, x]) => `summon armor_stand ${x}.0 -60 8.0 {Tags:["${name}"]}`),
  "probe:still_give": Object.keys(places).map(name => `effect give @e[tag=${name}] minecraft:glowing 2 0 true`),
  "probe:still_read": Object.keys(places).map(name => cleared(name, `@e[tag=${name}]`)),
  "probe:summon": [
    'summon cow 4.5 -60 4.5 {Tags:["m","plain"]}', 'summon skeleton 10.5 -60 4.5 {Tags:["m"]}', 'summon pig 4.5 -60 14.5 {Tags:["m"]}',
    'summon villager 14.5 -60 14.5 {Tags:["m"]}', 'summon slime 26.5 -60 26.5 {Size:1,Tags:["m"]}', 'summon sulfur_cube 26.5 -60 14.5 {Size:1,Tags:["m"]}',
    "item replace entity @e[type=skeleton] weapon.offhand with minecraft:totem_of_undying",
  ],
  "probe:give": ["effect give @e[tag=m] minecraft:glowing 900 0 true", "effect give @e[tag=m] minecraft:glowing 8 2 true"],
  "probe:strike": [
    "execute at @e[type=pig] run summon lightning_bolt", "execute at @e[type=villager] run summon lightning_bolt", "kill @e[type=slime]", "kill @e[type=sulfur_cube]",
    "damage @e[type=skeleton,limit=1] 1000 minecraft:generic", weaker("totem_same", kinds.totem!),
  ],
  "probe:acts": Object.entries(kinds).map(([kind, selector]) => weaker(`${kind}_acts`, selector)),
  "probe:below": [...Object.entries(kinds).map(([kind, selector]) => cleared(`${kind}_below`, selector)), "kill @e[type=!player]"],
  "probe:player": [
    `item replace entity ${bot} weapon.offhand with minecraft:totem_of_undying`, `effect give ${bot} minecraft:glowing infinite 1 true`,
    `damage ${bot} 1000 minecraft:generic`, `execute store success score #player_same t run effect give ${bot} minecraft:glowing 60 0 true`,
  ],
};
/** The functions of a run with the ticks after each. The player joins only after the chunks were read: one nearby makes them tick. */
const mobSteps: [string, number][] = [["drown", 20], ["still", 20], ["still_give", 60], ["still_read", 1], ["summon", 5], ["give", 2], ["strike", 40], ["acts", 190], ["drowned", 1], ["below", 2]];

it("moves and ends the glowing effect with a totem, a new kind of mob and a still chunk (#2256)", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-glowing-"));
  try {
    const input = join(work, "java"), functions = moveFunctions;
    const server = await startScenarioJava({functions}, undefined, JavaServer.startCarpet);
    let java: Scores;
    try {
      await loadScenarioDatapack(server, {functions}, []);
      await server.exec("function probe:init");
      await server.exec("gamerule spawn_mobs false");
      await server.exec("difficulty easy");
      await server.exec("time set midnight");
      await server.dump({});
      cpSync(server.worldDirectory, input, {recursive: true});
      await server.exec("tick freeze");
      for (const [name, ticks] of mobSteps) {
        await server.exec(`function probe:${name}`);
        // The wait in the water is another one on Bedrock, so each side starts the change itself.
        if (name === "drown") await server.exec("data merge entity @e[type=zombie,limit=1] {DrownedConversionTime:100}");
        await javaTicks(server, ticks);
      }
      await server.spawnFakePlayer(bot, [8.5, -60, 8.5]);
      await server.exec(`gamemode survival ${bot}`);
      // A player who just joined cannot be hurt for 3 seconds.
      await javaTicks(server, 80);
      await server.exec("function probe:player");
      java = await scoresOf(server, moveNames);
    } finally { await server.stop(); }
    console.log("JAVA " + JSON.stringify(java));
    expect(java).toEqual({
      // The stronger effect still acts, and the longer one below it comes back.
      plain_acts: 0, plain_below: 1,
      totem_acts: 1, totem_below: 0, totem_same: 1, player_same: 1,
      // The new mob has the effect that acted, without the one below it.
      pig_acts: 0, pig_below: 0, villager_acts: 0, villager_below: 0, slime_acts: 0, slime_below: 0, cube_acts: 0, cube_below: 0, drowned_acts: 0,
      // Nothing ticks beside the loaded area, so 2 seconds are not over after 3.
      inside: 0, next: 1,
    });

    const scores = await inBedrock<Scores>(work, input, `
  while (!dim.isChunkLoaded({x: ${places.inside}, y: -60, z: 8})) await system.waitTicks(1);
  for (const [name, ticks] of ${JSON.stringify(mobSteps)}) {
   call(name);
   if (name === "drown") dim.getEntities({type: "minecraft:zombie"})[0].triggerEvent("minecraft:convert_to_drowned");
   await system.waitTicks(ticks);
  }
  const p = spawnSimulatedPlayer({dimension: dim, ...at}, "${bot}", GameMode.Survival);
  await system.waitTicks(80);
  call("player");
  result = scoresOf(${JSON.stringify(moveNames)});`);
    // Bedrock does not load the chunk beside the area, so there is no entity in it.
    expect(scores).toEqual({...java, next: 0});
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
