import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources } from "@je2be/bridge";
import { convertWorld, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { nbtToPlain, parseSnbt } from "@je2be/core";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../bridge/src/scenario/java-version.ts";

// #1865: what `loot give` hands out with `set_components` in adventure mode: the blocks an item names, and what it breaks and
// places. The scenarios convert/loot-adventure* cover the puzzle around it.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {java: {version: string}; chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const bot = "LootBot";
/** The floor is the top of the flat world, and the bot stands right before the block it uses. */
const floor = [8, -61, 9] as const, front = [8, -60, 9] as const;
const items: [id: string, components: Record<string, unknown>, count: number][] = [
  ["iron_pickaxe", {can_break: {blocks: "minecraft:glass"}}, 1],
  // Bedrock drops both lists from the rest of a stack of candles.
  ["red_candle", {can_place_on: {blocks: "minecraft:red_concrete"}, can_break: {blocks: ["minecraft:glass", "minecraft:red_candle"]}}, 3],
];
/** 26.3 renamed the fields of loot tables. */
const datapack = (renamed: boolean) => ({
  lootTables: {"probe:gear": {pools: items.map(([id, components, count]) => ({rolls: 1, entries: [{type: "minecraft:item", name: "minecraft:" + id,
    [renamed ? "modifier" : "functions"]: [
      {[renamed ? "type" : "function"]: "minecraft:set_components", components: Object.fromEntries(Object.entries(components).map(([key, value]) => ["minecraft:" + key, value]))},
      {[renamed ? "type" : "function"]: "minecraft:set_count", count},
    ]}]}))}},
  functions: {"probe:gear": [`gamemode adventure ${bot}`, `loot give ${bot} loot probe:gear`]},
});
interface Held {id: string; count: number; canBreak: string[]; canPlaceOn: string[]}
interface Observed {given: Held[]; broken: boolean[]; placed: boolean[]; rest: Held[]}

type Predicate = {blocks: string | string[]};
const blocks = (value: unknown): string[] => {
  const list = (value as {predicates?: Predicate[]} | undefined)?.predicates ?? value ?? [];
  return ([list].flat() as Predicate[]).flatMap(predicate => predicate.blocks).sort();
};

async function recordJava(version: string | undefined, input: string): Promise<Observed> {
  const runtime = await scenarioJavaVersion(version ? {version} : undefined, true), pack = datapack(!version);
  const java = await startScenarioJava(pack, runtime, JavaServer.startCarpet);
  try {
    await loadScenarioDatapack(java, pack, [], runtime);
    await java.dump({});
    cpSync(java.worldDirectory, input, {recursive: true});
    const held = async (): Promise<Held[]> => {
      const response = await java.exec(`data get entity ${bot} Inventory`);
      return (nbtToPlain(parseSnbt(response.split(" has the following entity data: ")[1]!)) as {id: string; count: number; components?: Record<string, unknown>}[])
        .map(({id, count, components = {}}) => ({id, count, canBreak: blocks(components["minecraft:can_break"]), canPlaceOn: blocks(components["minecraft:can_place_on"])}));
    };
    const is = async (id: string) => /Test passed/.test(await java.exec(`execute if block ${front.join(" ")} ${id}`));
    await java.spawnFakePlayer(bot, [8.5, -60, 8.6]);
    await java.exec("function probe:gear");
    const given = await held(), broken: boolean[] = [], placed: boolean[] = [];
    for (const target of ["glass", "oak_planks"]) {
      await java.exec(`setblock ${front.join(" ")} ${target}`);
      await java.exec(`player ${bot} hotbar 1`);
      await java.exec(`player ${bot} look at 8.5 -59.5 9.5`);
      await java.exec(`player ${bot} attack continuous`);
      await java.waitGameTicks(80);
      await java.exec(`player ${bot} stop`);
      broken.push(!await is(target));
    }
    await java.exec(`player ${bot} hotbar 2`);
    for (const ground of ["red_concrete", "blue_concrete", "red_concrete"]) {
      await java.exec(`setblock ${front.join(" ")} air`);
      await java.exec(`setblock ${floor.join(" ")} ${ground}`);
      await java.rightClickFakePlayer(bot, [8.5, -59.97, 9.5]);
      await java.waitGameTicks(10);
      placed.push(await is("red_candle"));
    }
    return {given, broken, placed, rest: await held()};
  } finally { await java.stop(); }
}

async function runBedrock(input: string, converted: string): Promise<unknown> {
  convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
  const pack = join(converted, "behavior_packs/je2be_init");
  const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
  manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
  writeFileSync(manifestPath, JSON.stringify(manifest));
  writeFileSync(join(pack, "scripts/probe.js"), `
import { GameMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
const ids = list => list.map(id => id.includes(":") ? id : "minecraft:" + id).sort();
let started = false;
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:loot" || started) return;
 started = true;
 try {
  const dim = world.getDimension("overworld"), [x, y, z] = ${JSON.stringify(front)}, front = {x, y, z}, floor = {x, y: y - 1, z};
  while (!main.session || !dim.getBlock(front)) await system.waitTicks(1);
  const p = spawnSimulatedPlayer({dimension: dim, x: 8.5, y: -60, z: 8.6}, "${bot}", GameMode.Survival);
  await system.waitTicks(5);
  const source = "function probe:gear";
  const run = main.session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id: "probe:gear", tag: false}}]}});
  // A function without a return value has no result.
  if (run.status !== "executed" || !run.core.success && run.core.error !== "no result") throw Error("function failed: " + JSON.stringify(run));
  await system.waitTicks(5);
  const slots = p.getComponent("minecraft:inventory").container;
  const held = () => Array.from({length: slots.size}, (_, slot) => slots.getItem(slot)).filter(stack => stack)
   .map(stack => ({id: stack.typeId, count: stack.amount, canBreak: ids(stack.getCanDestroy()), canPlaceOn: ids(stack.getCanPlaceOn())}));
  const given = held(), broken = [], placed = [];
  for (const target of ["glass", "oak_planks"]) {
   dim.setBlockType(front, "minecraft:" + target);
   p.selectedSlotIndex = 0;
   await system.waitTicks(5);
   p.breakBlock(front, 1);
   // A fixed window: the planks stay, which no condition can end early.
   await system.waitTicks(60);
   p.stopBreakingBlock();
   broken.push(dim.getBlock(front).typeId !== "minecraft:" + target);
  }
  p.selectedSlotIndex = 1;
  for (const ground of ["red_concrete", "blue_concrete", "red_concrete"]) {
   dim.setBlockType(front, "minecraft:air");
   dim.setBlockType(floor, "minecraft:" + ground);
   // GameTest refuses a use within 10 ticks of the last (#1287).
   await system.waitTicks(12);
   p.useItemInSlotOnBlock(1, floor, "Up", {x: 0.5, y: 1, z: 0.5});
   await system.waitTicks(5);
   placed.push(dim.getBlock(front).typeId === "minecraft:red_candle");
  }
  console.warn("LOOT_RESULT " + JSON.stringify({given, broken, placed, rest: held()}));
 } catch (e) { console.warn("LOOT_ERROR " + e + e.stack); }
});
`);
  const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
  try {
    await bds.exec("tickingarea add 0 0 0 15 0 15 loot_probe");
    bds.console("scriptevent probe:loot run");
    const line = await bds.waitForLog(l => /LOOT_(RESULT|ERROR)/.test(l), 60_000, "loot result");
    expect(line).not.toContain("LOOT_ERROR");
    return JSON.parse(line.split("LOOT_RESULT ")[1]!);
  } finally { await bds.stop(); }
}

it.each([["1.20.5", "1.20.5"], ["the fixed version", undefined]])("gives items that break and are placed on the blocks of Java %s in adventure mode (#1865)", async (_, version) => {
  // The conversion reads the commands with the grammar of the world's version, which a fresh checkout does not have.
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === (version ?? config.java.version))!);
  const work = mkdtempSync(join(tmpdir(), "je2be-loot-adventure-"));
  try {
    const java = await recordJava(version, join(work, "java"));
    const candle = {id: "minecraft:red_candle", canBreak: ["minecraft:glass", "minecraft:red_candle"], canPlaceOn: ["minecraft:red_concrete"]};
    // Java refuses the other blocks, and what is left of the stack is unchanged.
    expect(java).toMatchObject({given: [{id: "minecraft:iron_pickaxe", canBreak: ["minecraft:glass"], canPlaceOn: []}, {...candle, count: 3}],
      broken: [true, false], placed: [true, false, true], rest: [{}, {...candle, count: 1}]});
    expect(await runBedrock(join(work, "java"), join(work, "converted"))).toEqual(java);
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
