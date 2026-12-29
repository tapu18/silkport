// #1864: a menu of interactions side by side, each with its text on the front face and a wall just behind that face.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer } from "@je2be/bridge";
import { buildConvertedWorld, javaTicks } from "../../bridge/src/scenario/run.ts";

const front = 12.999;
const boxes = [["start", 8.5, 1.3, 1.92], ["black", 9.4, 1.9, 1.2], ["white", 7.6, 1.9, 1.2]] as const;
/** Where the player looks on the front face. */
const aims: Record<string, [x: number, y: number]> = {
  start: [8.5, 1.45], black: [9.4, 2.05], white: [7.6, 2.05],
  // Where the text display is.
  start_text: [8.5, 1.301], black_text: [9.4, 1.901], white_text: [7.6, 1.901],
  start_top: [8.5, 1.57], black_bottom: [9.4, 1.93],
  between: [9.1, 1.75], above: [9.4, 2.5], below: [8.5, 1], beside: [8.5, 2.05],
};
/** Looked at again after the command block made "white" taller. */
const grownAims: typeof aims = { grown: [7.6, 2.6], grown_white: [7.6, 2.05], grown_black: [9.4, 2.6] };
const grow = "setblock 2 -60 3 redstone_block";
const floor = -60, stand = [8.5, floor, 10.5] as const;
const menu = [
  `setblock 2 -60 2 command_block{Command:"data modify entity @e[type=interaction,tag=white,limit=1] height set value 0.8f"}`,
  `fill 6 ${floor} 13 10 ${floor + 3} 13 barrier`,
  ...boxes.flatMap(([tag, x, y, width]) => [
    `summon text_display ${x} ${floor + y} ${front} {Tags:["label"],Rotation:[180f,0f],text:"${tag}"}`,
    `summon interaction ${x} ${floor + y} ${(front + width / 2).toFixed(3)} {Tags:["menu","${tag}"],width:${width}f,height:0.3f}`,
  ]),
];
const record = new URL("./interaction-aim.java.json", import.meta.url);

it("records which interaction of a menu a Java player clicks", async () => {
  const java = await JavaServer.startCarpet({forceload: [0, 0, 15, 15]});
  const clicked: Record<string, string[]> = {};
  try {
    for (const command of menu) await java.exec(command);
    await java.spawnFakePlayer("AimBot", [...stand]);
    for (const [name, [x, y]] of Object.entries({...aims, ...grownAims})) {
      if (name === "grown") { await java.exec(grow); await javaTicks(java, 5); }
      await java.rightClickFakePlayer("AimBot", [x, floor + y, front]);
      await javaTicks(java, 3);
      clicked[name] = [];
      for (const [tag] of boxes) {
        if ((await java.exec(`execute if data entity @e[type=interaction,tag=${tag},limit=1] interaction`)).includes("Test passed")) clicked[name].push(tag);
        await java.exec(`data remove entity @e[type=interaction,tag=${tag},limit=1] interaction`);
      }
    }
  } finally { await java.stop(); }
  if (process.env.JE2BE_RECORD === "1") writeFileSync(record, JSON.stringify(clicked, null, 2) + "\n");
  else expect(clicked).toEqual(JSON.parse(readFileSync(record, "utf8")));
});

it("lets a Bedrock player click the same interaction of the menu", async () => {
  const {work, world} = await buildConvertedWorld({description: "", setup: menu, actions: [], observe: {}}, []);
  const pack = join(world, "behavior_packs/je2be_init"), path = join(pack, "manifest.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(join(pack, "scripts/probe.js"), `
import "./main.js";
import {system, world, GameMode} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
let clicked = [];
world.afterEvents.dataDrivenEntityTrigger.subscribe(({entity, eventId}) => { if (eventId === "je2be:clicked") clicked.push(...entity.getTags().filter(tag => tag !== "menu")); });
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:aim") return;
  const result = {};
  try {
    const dimension = world.getDimension("overworld"), [x, y, z] = ${JSON.stringify(stand)};
    if (dimension.getEntities({type: "je2be:interaction"}).length !== ${boxes.length}) throw Error("the menu is not there");
    const bot = spawnSimulatedPlayer({x, y, z, dimension}, "AimBot", GameMode.Survival);
    await system.waitTicks(20);
    bot.teleport({x, y, z});
    for (const [name, [x, y]] of Object.entries(${JSON.stringify({...aims, ...grownAims})})) {
      if (name === "grown") { dimension.runCommand("${grow}"); await system.waitTicks(10); }
      bot.lookAtLocation({x, y: ${floor} + y, z: ${front}});
      await system.waitTicks(10);
      clicked = [];
      bot.interact();
      await system.waitTicks(2);
      result[name] = clicked;
    }
  } catch (error) { result.error = String(error); }
  console.warn("AIM_PROBE " + JSON.stringify(result));
});
`);
  manifest.modules[0].entry = "scripts/probe.js";
  manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
  writeFileSync(path, JSON.stringify(manifest));
  let server: BedrockServer | undefined;
  try {
    server = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true});
    await server.waitForLog(line => line.includes("[je2be] initialized"), 30_000, "initialize");
    await server.waitTicks(20);
    server.console("scriptevent probe:aim");
    const line = await server.waitForLog(line => line.includes("AIM_PROBE "), 30_000, "clicks");
    // Bedrock also takes clicks just above a box, whatever type it runs as. Java takes none there.
    expect(JSON.parse(line.slice(line.indexOf("AIM_PROBE ") + 10))).toEqual({...JSON.parse(readFileSync(record, "utf8")), between: ["start"]});
  } finally { await server?.stop(); rmSync(work, {recursive: true, force: true}); }
});
