// #1797: what a player in adventure mode can do to a filled item frame. Java keeps a frame with Fixed as it is; BE has no such
// state, so the frame block that stands in for it takes the hits and the clicks.
// JE2BE_FRAME_RESULTS=1 rewrites results.fixed.json.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, createDataPack, JavaServer, layFloorSource } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";

const resultsFile = new URL("./results.fixed.json", import.meta.url);
const check = (edition: "java" | "bedrock", result: unknown) => {
  const saved = (() => { try { return JSON.parse(readFileSync(resultsFile, "utf8")); } catch { return {}; } })();
  if (process.env.JE2BE_FRAME_RESULTS) writeFileSync(resultsFile, JSON.stringify({...saved, [edition]: result}, null, 1) + "\n");
  else expect(result).toEqual(saved[edition]);
};

const script = `
import { BlockPermutation, Direction, GameMode, ItemStack, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
${layFloorSource}
const wait = n => system.waitTicks(n);
async function probe() {
 const dim = world.getDimension("overworld"), r = {};
 await layFloor(dim, "fill 0 -58 0 30 -58 20 stone");
 const player = spawnSimulatedPlayer({dimension: dim, x: 4.5, y: -57, z: 6.5}, "Framer", GameMode.Survival);
 await wait(10);
 const inv = player.getComponent("minecraft:inventory").container;
 let x = 2;
 for (const mode of ["Survival", "Adventure"]) {
  // The frame is on the south wall, at the height of the eyes.
  const pos = {x, y: -56, z: 8}, at = () => dim.getBlock(pos);
  dim.getBlock({x, y: -56, z: 9}).setType("minecraft:stone");
  // A comparator behind the wall gives the rotation of the item, which the API does not have, as the power of the wire.
  for (const z of [10, 11]) dim.getBlock({x, y: -57, z}).setType("minecraft:stone");
  dim.getBlock({x, y: -56, z: 11}).setType("minecraft:redstone_wire");
  dim.getBlock({x, y: -56, z: 10}).setPermutation(BlockPermutation.resolve("minecraft:unpowered_comparator", {"minecraft:cardinal_direction": "north"}));
  at().setPermutation(BlockPermutation.resolve("minecraft:frame", {facing_direction: 2}));
  player.setGameMode(GameMode.Survival);
  player.teleport({x: x + 0.5, y: -57, z: 6.5}, {facingLocation: {x: x + 0.5, y: -55.5, z: 8.9}});
  inv.clearAll(); inv.setItem(0, new ItemStack("minecraft:clock"));
  await wait(10);
  player.useItemInSlotOnBlock(0, pos, Direction.North, {x: 0.5, y: 0.5, z: 0.9});
  await wait(5);
  player.setGameMode(GameMode[mode]);
  inv.clearAll();
  await wait(5);
  const read = () => {
   const frame = at().typeId === "minecraft:frame", item = frame ? at().getItemStack(1, true)?.typeId : null;
   return {frame, power: dim.getBlock({x, y: -56, z: 11}).permutation.getState("redstone_signal"), item: item === "minecraft:frame" ? null : item, 
    // The player may or may not have picked the item up by now, so what lies there and what they hold count together.
    out: [...dim.getEntities({type: "minecraft:item"}).map(e => e.getComponent("minecraft:item").itemStack.typeId),
     ...Array.from({length: inv.size}, (_, i) => inv.getItem(i)?.typeId).filter(Boolean)]};
  };
  const steps = {before: read()};
  player.interactWithBlock(pos, Direction.North); await wait(8);
  steps.click = read();
  for (const n of ["hit1", "hit2"]) {
   player.breakBlock(pos, Direction.North); await wait(2); player.stopBreakingBlock(); await wait(5);
   steps[n] = read();
  }
  for (const e of dim.getEntities({type: "minecraft:item"})) e.remove();
  r[mode.toLowerCase()] = steps;
  x += 6;
 }
 player.remove();
 return r;
}
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:run") return;
 try { console.warn("FRAME_RESULT " + JSON.stringify(await probe())); } catch (e) { console.warn("FRAME_ERROR " + e + e.stack); }
});
`;

it("records what clicks and hits do to a filled frame in BE", async () => {
  const pack = createDataPack({});
  const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.modules.push({type: "script", language: "javascript", entry: "scripts/main.js", uuid: crypto.randomUUID(), version: [0, 1, 0]});
  manifest.dependencies = [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}, {module_name: "@minecraft/server-gametest", version: "1.0.0-beta"}];
  writeFileSync(manifestPath, JSON.stringify(manifest));
  mkdirSync(join(pack, "scripts"), {recursive: true});
  writeFileSync(join(pack, "scripts/main.js"), script);
  try {
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 31, 31]});
    let line: string;
    try {
      bds.console("scriptevent probe:run x");
      line = await bds.waitForLog(l => /FRAME_(RESULT|ERROR)/.test(l), 60_000, "probe");
    } finally { await bds.stop(); }
    expect(line).not.toContain("FRAME_ERROR");
    check("bedrock", JSON.parse(line.split("FRAME_RESULT ")[1]!));
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 120_000);

it("records what hits and clicks do to a fixed and a loose frame in Java", async () => {
  const java = await JavaServer.startCarpet();
  const player = "Framer", result: Record<string, unknown> = {};
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    await java.exec("fill 0 99 0 30 99 20 stone");
    await java.spawnFakePlayer(player, [2.5, 100, 6.5]);
    let x = 2;
    for (const mode of ["survival", "adventure"]) for (const fixed of [false, true]) {
      await java.exec(`setblock ${x} 101 9 stone`);
      await java.exec(`gamemode ${mode} ${player}`);
      await java.exec(`tp ${player} ${x + 0.5} 100 6.5 0 0`);
      await java.exec(`summon item_frame ${x} 101 8 {Tags:["probe"],Facing:2b,Item:{id:"minecraft:clock",count:1}${fixed ? ",Fixed:1b" : ""}}`);
      await pause(500);
      const read = async () => ({
        frame: /passed/.test(await java.exec("execute if entity @e[type=item_frame,tag=probe]")),
        item: /passed/.test(await java.exec("execute if entity @e[type=item_frame,tag=probe,nbt={Item:{id:\"minecraft:clock\"}}]")),
        rotation: /: (\d+)b/.exec(await java.exec("data get entity @e[type=item_frame,tag=probe,limit=1] ItemRotation"))?.[1] ?? null,
      });
      const steps: Record<string, unknown> = {before: await read()};
      for (const [name, action] of [["click", "use"], ["hit1", "attack"], ["hit2", "attack"]] as const) {
        await java.exec(`player ${player} ${action} once`);
        await pause(700);
        steps[name] = await read();
      }
      result[`${mode}.${fixed ? "fixed" : "loose"}`] = steps;
      await java.exec("kill @e[type=item_frame]");
      await java.exec("kill @e[type=item]");
      x += 6;
    }
  } finally { await java.stop(); }
  check("java", result);
}, 180_000);
