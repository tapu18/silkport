// #1848: which events a script gets when a player hits a frame, whether it can cancel them, and what Java keeps of a frame with
// Fixed or Invulnerable. JE2BE_FRAME_RESULTS=1 rewrites results.guard.json.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, createDataPack, JavaServer, layFloorSource } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";

const resultsFile = new URL("./results.guard.json", import.meta.url);
const check = (edition: "java" | "bedrock", result: unknown) => {
  const saved = (() => { try { return JSON.parse(readFileSync(resultsFile, "utf8")); } catch { return {}; } })();
  if (process.env.JE2BE_FRAME_RESULTS) writeFileSync(resultsFile, JSON.stringify({...saved, [edition]: result}, null, 1) + "\n");
  else expect(result).toEqual(saved[edition]);
};

const script = `
import { BlockPermutation, Direction, GameMode, ItemStack, StructureSaveMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
${layFloorSource}
const wait = n => system.waitTicks(n);
let events = [], guard = false;
const inside = block => { const id = block.typeId === "minecraft:frame" ? block.getItemStack(1, true)?.typeId : null; return id === "minecraft:frame" ? null : id; };
const note = (name, block) => { if (block.z === 8) events.push([name, block.typeId, inside(block)]); };
world.beforeEvents.playerBreakBlock.subscribe(e => { note("before.playerBreakBlock", e.block); if (guard) e.cancel = true; });
world.afterEvents.playerBreakBlock.subscribe(e => note("after.playerBreakBlock", e.block));
world.afterEvents.entityHitBlock.subscribe(e => note("after.entityHitBlock", e.hitBlock));
world.beforeEvents.playerInteractWithBlock.subscribe(e => { note("before.playerInteractWithBlock", e.block); if (guard) e.cancel = true; });
world.afterEvents.playerInteractWithBlock.subscribe(e => note("after.playerInteractWithBlock", e.block));
world.afterEvents.entitySpawn.subscribe(({entity}) => { if (entity.isValid && entity.typeId === "minecraft:item") events.push(["after.entitySpawn", entity.getComponent("minecraft:item").itemStack.typeId, null]); });
async function probe() {
 const dim = world.getDimension("overworld"), r = {};
 await layFloor(dim, "fill 0 -58 0 40 -58 20 stone");
 const player = spawnSimulatedPlayer({dimension: dim, x: 4.5, y: -57, z: 6.5}, "Framer", GameMode.Survival);
 await wait(10);
 const inv = player.getComponent("minecraft:inventory").container;
 let x = 2;
 for (const mode of ["Survival", "Creative"]) for (const guarded of [false, true]) {
  const pos = {x, y: -56, z: 8}, at = () => dim.getBlock(pos);
  dim.getBlock({x, y: -56, z: 9}).setType("minecraft:stone");
  at().setPermutation(BlockPermutation.resolve("minecraft:frame", {facing_direction: 2}));
  guard = false;
  player.setGameMode(GameMode.Survival);
  player.teleport({x: x + 0.5, y: -57, z: 6.5}, {facingLocation: {x: x + 0.5, y: -55.5, z: 8.9}});
  inv.clearAll();
  const sword = new ItemStack("minecraft:clock"); sword.nameTag = "Kept"; inv.setItem(0, sword);
  await wait(10);
  player.useItemInSlotOnBlock(0, pos, Direction.North, {x: 0.5, y: 0.5, z: 0.9});
  await wait(5);
  player.setGameMode(GameMode[mode]);
  inv.clearAll();
  await wait(5);
  world.structureManager.delete("probe:kept");
  world.structureManager.createFromWorld("probe:kept", dim, pos, pos, {includeEntities: false, saveMode: StructureSaveMode.Memory});
  guard = guarded;
  const steps = {};
  const read = () => { const seen = events; events = []; return {block: at().typeId, item: inside(at()), events: seen}; };
  read();
  player.interactWithBlock(pos, Direction.North); await wait(8);
  steps.click = read();
  for (const n of ["hit1", "hit2"]) {
   player.breakBlock(pos, Direction.North); await wait(2); player.stopBreakingBlock(); await wait(5);
   steps[n] = read();
  }
  // Whether the block comes back from a copy with its item.
  world.structureManager.place("probe:kept", dim, pos); await wait(2);
  steps.restored = {...read(), facing: at().permutation.getState("facing_direction")};
  guard = false;
  for (const e of dim.getEntities({type: "minecraft:item"})) e.remove();
  inv.clearAll();
  r[mode.toLowerCase() + (guarded ? ".cancelled" : "")] = steps;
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

it("records the events of clicks and hits on a filled frame in BE, and what cancelling them does", async () => {
  const pack = createDataPack({});
  const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.modules.push({type: "script", language: "javascript", entry: "scripts/main.js", uuid: crypto.randomUUID(), version: [0, 1, 0]});
  manifest.dependencies = [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}, {module_name: "@minecraft/server-gametest", version: "1.0.0-beta"}];
  writeFileSync(manifestPath, JSON.stringify(manifest));
  mkdirSync(join(pack, "scripts"), {recursive: true});
  writeFileSync(join(pack, "scripts/main.js"), script);
  try {
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 47, 31]});
    let line: string;
    try {
      bds.console("scriptevent probe:run x");
      line = await bds.waitForLog(l => /FRAME_(RESULT|ERROR)/.test(l), 60_000, "probe");
    } finally { await bds.stop(); }
    expect(line).not.toContain("FRAME_ERROR");
    check("bedrock", JSON.parse(line.split("FRAME_RESULT ")[1]!));
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 120_000);

const flags = {fixed: "Fixed:1b", invulnerable: "Invulnerable:1b", both: "Fixed:1b,Invulnerable:1b"};

it("records what Java keeps of a frame with Fixed or Invulnerable", async () => {
  const java = await JavaServer.startCarpet();
  const player = "Framer", result: Record<string, unknown> = {};
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const has = async (more = "") => /passed/.test(await java.exec(`execute if entity @e[type=item_frame,tag=probe${more}]`));
  const read = async () => ({
    frame: await has(), item: await has(",nbt={Item:{id:\"minecraft:clock\"}}"),
    rotation: /: (\d+)b/.exec(await java.exec("data get entity @e[type=item_frame,tag=probe,limit=1] ItemRotation"))?.[1] ?? null,
  });
  const clear = async () => { await java.exec("kill @e[type=item_frame]"); await java.exec("kill @e[type=item]"); };
  try {
    await java.exec("fill 0 99 0 60 99 20 obsidian");
    await java.spawnFakePlayer(player, [2.5, 100, 6.5]);
    let x = 2;
    const summon = (nbt: string) => java.exec(`summon item_frame ${x} 101 8 {Tags:["probe"],Facing:2b,Item:{id:"minecraft:clock",count:1},${nbt}}`);
    for (const mode of ["survival", "adventure", "creative"]) for (const [name, nbt] of Object.entries(flags)) {
      await java.exec(`setblock ${x} 101 9 stone`);
      await java.exec(`gamemode ${mode} ${player}`);
      await java.exec(`tp ${player} ${x + 0.5} 100 6.5 0 0`);
      await summon(nbt);
      await pause(500);
      const steps: Record<string, unknown> = {before: await read()};
      for (const [step, action] of [["click", "use"], ["hit1", "attack"], ["hit2", "attack"]] as const) {
        await java.exec(`player ${player} ${action} once`);
        await pause(700);
        steps[step] = await read();
      }
      result[`${mode}.${name}`] = steps;
      await clear();
      x += 6;
    }
    // `data` changes what a player can do from the next click on.
    await java.exec(`gamemode survival ${player}`);
    await java.exec(`setblock ${x} 101 9 stone`);
    await java.exec(`tp ${player} ${x + 0.5} 100 6.5 0 0`);
    await summon("Fixed:0b");
    await pause(500);
    const written: Record<string, unknown> = {};
    for (const [step, command] of [["fixed", "data merge entity @e[tag=probe,limit=1] {Fixed:1b}"], ["loose", "data remove entity @e[tag=probe,limit=1] Fixed"]] as const) {
      await java.exec(command);
      await java.exec(`player ${player} use once`);
      await pause(700);
      written[step] = {...await read(), value: /: (\d+)b/.exec(await java.exec("data get entity @e[tag=probe,limit=1] Fixed"))?.[1] ?? null};
    }
    result.written = written;
    await clear();
    // The loss of the block behind the frame, and a TNT next to it.
    for (const [name, nbt] of Object.entries({loose: "Fixed:0b", ...flags})) {
      const lost: Record<string, unknown> = {};
      await java.exec(`setblock ${x} 101 9 stone`);
      await summon(nbt);
      await java.exec(`setblock ${x} 101 9 air`);
      await pause(6000);
      lost.support = await read();
      await clear();
      await java.exec(`setblock ${x} 101 9 obsidian`);
      await summon(nbt);
      await java.exec(`summon tnt ${x}.5 100 6.5 {fuse:1}`);
      await pause(1000);
      lost.tnt = await read();
      await clear();
      result[`lost.${name}`] = lost;
    }
  } finally { await java.stop(); }
  check("java", result);
}, 240_000);
