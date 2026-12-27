import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, waitForLog } from "@je2be/bridge";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// #1763: which entities press the plates and trip the wire they are in. Both editions run the same functions.
const standIns: Record<string, string> = {marker: "", block_display: "", text_display: "", item_display: "", interaction: "", item_frame: ",Facing:1b", glow_item_frame: ",Facing:1b"};
const kinds: Record<string, string> = {...standIns, pig: ",NoAI:1b", armor_stand: "", item: ',PickupDelay:32767s,Age:-32768s,Item:{id:"minecraft:stone",count:1}'};
const blocks: Record<string, string> = {
  stone_pressure_plate: "[powered=false]", polished_blackstone_pressure_plate: "[powered=false]", oak_pressure_plate: "[powered=false]",
  light_weighted_pressure_plate: "[power=0]", heavy_weighted_pressure_plate: "[power=0]", tripwire: "[powered=false]",
};
const floor = "fill 0 -61 0 63 -61 63 stone";
const cells = Object.keys(kinds).concat("nothing").flatMap((kind, i) => Object.keys(blocks).map((block, j) => ({kind, block, x: 4 + j * 5, z: 2 + i * 5, tag: `${kind}_${j}`})));
const occupied = cells.filter(({kind}) => kind !== "nothing");
const functions: Record<string, string[]> = {
  "p:put": cells.map(({block, x, z}) => `setblock ${x} -60 ${z} ${block}`),
  "p:clear": cells.map(({x, z}) => `setblock ${x} -60 ${z} air`),
  "p:summon": occupied.map(({kind, x, z, tag}) => `summon ${kind} ${x}.5 -60 ${z}.5 {Tags:["${kind in standIns ? "s" : "control"}","${tag}"]${kinds[kind]}}`),
  "p:up": ["execute as @e[tag=s] at @s run tp @s ~ ~3 ~"],
  "p:down": ["execute as @e[tag=s] at @s run tp @s ~ ~-3 ~"],
  "p:to": occupied.map(({x, z, tag}) => `tp @e[tag=${tag}] ${x}.5 -60 ${z}.5`),
  // Java's place of a frame is a thirty-second above its block.
  "p:places": ["scoreboard objectives add placed dummy", "scoreboard players set count placed 0",
    ...occupied.filter(({kind}) => kind in standIns).map(({x, z, tag}) => `execute positioned ${x}.5 -60 ${z}.5 if entity @e[tag=${tag},distance=..0.04] run scoreboard players add count placed 1`)],
};
/** What runs before each look at the blocks. The controls stay, because they would fall. */
const phases: Record<string, string[]> = {summoned: ["put", "summon"], away: ["up"], back: ["down"], named: ["up", "to"], under: ["clear", "put"]};
for (const phase of Object.keys(phases)) functions[`p:see_${phase}`] = cells.map(({kind, block, x, z}) =>
  `execute if block ${x} -60 ${z} ${block} unless block ${x} -60 ${z} ${block}${blocks[block]} run data modify storage p:seen ${phase}.${kind}.${block} set value 1b`);
const datapack = {functions};
type Pressed = Record<string, Record<string, string[]>>;

it("lets stand-ins press no pressure plate and trip no wire, as in Java", async () => {
  const java = await startScenarioJava(datapack);
  const expected: {pressed: Pressed; placed: number} = {pressed: {}, placed: 0};
  try {
    await java.exec("gamerule spawn_mobs false");
    await java.exec(floor);
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("tick unfreeze");
    for (const [phase, names] of Object.entries(phases)) {
      for (const name of names) await java.exec(`function p:${name}`);
      await java.waitGameTicks(45);
      await java.exec(`function p:see_${phase}`);
      expected.pressed[phase] = {};
      for (const kind of [...Object.keys(kinds), "nothing"]) {
        expected.pressed[phase][kind] = [...(await java.exec(`data get storage p:seen ${phase}.${kind}`)).matchAll(/(\w+): 1b/g)].map(match => match[1]!).sort();
      }
    }
    await java.exec("function p:places");
    expected.placed = Number(/has (\d+)/.exec(await java.exec("scoreboard players get count placed"))?.[1]);
  } finally { await java.stop(); }
  const golden = new URL("./pressure-plates.java.json", import.meta.url);
  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, JSON.stringify(expected, null, 2) + "\n");
  expect(expected).toEqual(JSON.parse(readFileSync(golden, "utf8")));

  const {work, world} = await buildConvertedWorld({description: "", setup: ["gamerule spawn_mobs false", floor], datapack, actions: [], observe: {}}, []);
  let bds: BedrockServer | undefined;
  try {
    const pack = join(world, "behavior_packs/je2be_init");
    writeFileSync(join(pack, "scripts/probe.js"), `
import {system, world} from "@minecraft/server";
import * as main from "./main.js";
const cells = ${JSON.stringify(cells)}, phases = ${JSON.stringify(phases)};
const pushed = [];
for (const signal of ["pressurePlatePush", "tripWireTrip"]) world.afterEvents[signal].subscribe(({source, sources = [source], block}) => {
  for (const {typeId} of sources) if (typeId.startsWith("je2be:")) pushed.push(typeId + " " + block.typeId + " " + phase);
});
let phase;
const run = name => {
  const id = "p:" + name, result = main.session.execute({source: "function " + id, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: 9 + id.length, value: {kind: "resource", id, tag: false}}]}});
  if (result.status !== "executed") throw Error(name + " failed " + JSON.stringify(result));
};
const see = () => {
  const pressed = {};
  for (const {kind, block, x, z} of cells) {
    const {redstone_signal, powered_bit} = world.getDimension("overworld").getBlock({x, y: -60, z}).permutation.getAllStates();
    pressed[kind] ??= [];
    if (redstone_signal ?? powered_bit) pressed[kind].push(block);
  }
  for (const list of Object.values(pressed)) list.sort();
  return pressed;
};
const placed = async () => {
  run("places");
  await system.waitTicks(2);
  return world.scoreboard.getObjective("placed").getScore("count");
};
system.afterEvents.scriptEventReceive.subscribe(async event => {
  if (event.id !== "probe:plates") return;
  try {
    const pressed = {};
    if (event.message === "restarted") { await system.waitTicks(45); pressed.restarted = see(); }
    else if (event.message === "unseen") {
      // Nothing tells the runtime of these blocks before they are pressed.
      const at = ({x, z}) => world.getDimension("overworld").getBlock({x, y: -60, z}), types = cells.map(cell => at(cell).typeId);
      // Without the blocks, the stand-ins go down to Java's place.
      ["clear", "up", "down"].forEach(run);
      await system.waitTicks(5);
      cells.forEach((cell, i) => at(cell).setType(types[i]));
      await system.waitTicks(80);
      pressed.unseen = see();
    }
    else for (const [name, before] of Object.entries(phases)) {
      phase = name;
      before.forEach(run);
      await system.waitTicks(45);
      pressed[name] = see();
    }
    console.warn("PLATES " + JSON.stringify({pressed, placed: await placed(), pushed}));
  } catch (error) { console.warn("PLATES " + JSON.stringify({error: String(error) + error.stack})); }
});
`);
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    bds = await BedrockServer.start({world, worldSettings: "preserve"});
    const look = async (message: string) => {
      await bds!.waitForLog(line => line.includes("[je2be] datapacks loaded:"), 30_000, "datapacks");
      const from = bds!.log.length;
      bds!.console(`scriptevent probe:plates ${message}`);
      await waitForLog(bds!.log, line => line.includes("PLATES {"), 60_000, from);
      const actual = jsonLines<{error?: string; pressed: Pressed; placed: number; pushed: string[]}>(bds!.log, "PLATES", from).at(-1)!;
      expect(actual.error, bds!.log.join("\n")).toBeUndefined();
      return actual;
    };
    expect(await look("all")).toEqual({...expected, pushed: []});
    const {pushed, ...unseen} = await look("unseen");
    expect(pushed).not.toEqual([]);
    expect(unseen).toEqual({pressed: {unseen: expected.pressed.under}, placed: expected.placed});
    bds = await bds.restart();
    expect(await look("restarted")).toEqual({pressed: {restarted: expected.pressed.under}, placed: expected.placed, pushed: []});
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
});
