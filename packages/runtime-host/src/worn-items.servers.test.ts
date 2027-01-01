import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer } from "@je2be/bridge";
import { jsonLines } from "../../bridge/src/poc-kit.ts";

// What scenarios/datapack/worn-item-components cannot see (#1166): an item that leaves an armor stand or a mob, and the records after
// a restart. A simulated player's click raises no playerInteractWithEntity (#490), so the probe calls the handler after it.
const here = dirname(fileURLToPath(import.meta.url));
const probe = `
import { GameMode, ItemStack, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import { nbt, RuntimeState } from "@je2be/core";
import { buildStack } from "./item-command.ts";
import { commandSlots, storedItemComponents } from "./item-nbt.ts";
import { trackReplaced } from "./replaced-entities.ts";
import { settleClick, trackWornItems, wornStack } from "./worn-items.ts";
trackReplaced();
const scores = new RuntimeState().scores;
trackWornItems(() => scores);
const dim = () => world.getDimension("overworld");
const head = "slot.armor.head", hand = "slot.weapon.mainhand";
const custom = (id, key, rest = {}) => buildStack({id: "minecraft:" + id, amount: 1, ...(key !== undefined && {customData: nbt.compound({key: nbt.int(key)})}), ...rest}, id => id);
const look = stack => stack ? [stack.typeId.slice(10), stack.amount, stack.getComponent("minecraft:durability")?.damage ?? null, storedItemComponents(stack).value.get("minecraft:custom_data")?.value.get("key")?.value ?? null, stack.nameTag ?? null] : null;
const spawn = (type, x, z, gear) => {
  const entity = dim().spawnEntity("minecraft:" + type, {x: x + 0.5, y: -59, z: z + 0.5});
  for (const [slot, stack] of Object.entries(gear)) if (!commandSlots(entity).write(slot, stack)) throw Error("rejected " + slot);
  return entity;
};
const drops = at => dim().getEntities({type: "minecraft:item", location: at, maxDistance: 4}).map(item => look(item.getComponent("minecraft:item").itemStack)).sort();
let player;
const operations = {
  async setup() {
    dim().runCommand("gamerule domobspawning false");
    dim().runCommand("fill 2 -60 2 60 -60 60 obsidian");
    player = spawnSimulatedPlayer({dimension: dim(), x: 18.5, y: -59, z: 20.5}, "Taker", GameMode.Survival);
    await system.waitTicks(20);
    return true;
  },
  async clicks() {
    const container = player.getComponent("minecraft:inventory").container, out = {};
    const cases = {
      take: [{"armor.head": custom("iron_helmet", 7, {damage: 5, name: "Crown"})}, undefined],
      put: [{}, custom("iron_helmet", 8, {damage: 3})],
      swap: [{"armor.head": custom("iron_helmet", 7)}, custom("golden_helmet", 8)],
      swapAlike: [{"armor.head": custom("iron_helmet", 7)}, custom("iron_helmet", 8)],
      keep: [{"armor.head": custom("iron_helmet", 7)}, custom("paper", 8, {amount: 1})],
      plain: [{"armor.head": custom("iron_helmet")}, undefined],
    };
    for (const [name, [gear, held]] of Object.entries(cases)) {
      const stand = spawn("armor_stand", 20, 20, gear);
      container.clearAll();
      container.setItem(player.selectedSlotIndex, held);
      player.teleport({x: 18.5, y: -59, z: 20.5}, {facingLocation: {x: 20.5, y: -58, z: 20.5}});
      await system.waitTicks(6);
      player.interactWithEntity(stand);
      settleClick(player, stand, held);
      out[name] = {hand: look(container.getItem(player.selectedSlotIndex)), head: look(wornStack(stand, head)), main: look(wornStack(stand, hand))};
      stand.remove();
      await system.waitTicks(1);
    }
    return out;
  },
  async broken() {
    const at = {x: 40.5, y: -59, z: 40.5};
    const stand = spawn("armor_stand", 40, 40, {"armor.head": custom("iron_helmet", 7, {damage: 5}), "armor.chest": custom("iron_chestplate"), "weapon.mainhand": custom("paper", 9)});
    await system.waitTicks(3);
    stand.kill();
    await system.waitTicks(3);
    return drops(at);
  },
  async worn() {
    const zombie = spawn("zombie", 50, 50, {"armor.head": custom("iron_helmet", 7, {damage: 5})});
    zombie.runCommand("replaceitem entity @s slot.armor.head 0 iron_helmet 1 9");
    const worn = look(wornStack(zombie, head));
    zombie.runCommand("replaceitem entity @s slot.armor.head 0 iron_helmet 1 2");
    const other = look(wornStack(zombie, head));
    zombie.remove();
    return [worn, other];
  },
  save() {
    const stand = spawn("armor_stand", 30, 50, {"armor.head": custom("iron_helmet", 7, {damage: 5, name: "Crown"})});
    stand.addTag("kept");
    return look(wornStack(stand, head));
  },
  restarted() { return look(wornStack(dim().getEntities({tags: ["kept"]})[0], head)); },
};
system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
  if (id !== "probe:worn") return;
  let reply;
  try {
    while (!dim().isChunkLoaded({x: 30, y: -50, z: 50}) || !dim().isChunkLoaded({x: 60, y: -50, z: 60})) await system.waitTicks(1);
    await system.waitTicks(10);
    reply = {op: message, result: await operations[message]()};
  } catch (error) { reply = {op: message, error: String(error) + error.stack}; }
  console.warn("WORN " + JSON.stringify(reply));
});
`;

it("gives the whole item back when it leaves an armor stand, and keeps it over a restart", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-worn-"));
  try {
    cpSync(join(here, "../../../poc/stand-equipment/pack/manifest.json"), join(pack, "manifest.json"));
    await build({stdin: {contents: probe, resolveDir: here, loader: "js"}, outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
    let bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 63, 63]});
    const call = async (op: string) => {
      const from = bds.log.length;
      bds.console(`scriptevent probe:worn ${op}`);
      await bds.waitForLog(line => line.includes(`WORN {"op":"${op}"`), 30_000, op);
      const reply = jsonLines<{result?: unknown; error?: string}>(bds.log, "WORN", from)[0]!;
      if (reply.error) throw Error(`${op}: ${reply.error}`);
      return reply.result;
    };
    try {
      await call("setup");
      expect.soft(await call("clicks")).toEqual({
        take: {hand: ["iron_helmet", 1, 5, 7, "Crown"], head: null, main: null},
        put: {hand: null, head: ["iron_helmet", 1, 3, 8, null], main: null},
        swap: {hand: ["iron_helmet", 1, 0, 7, null], head: ["golden_helmet", 1, 0, 8, null], main: null},
        swapAlike: {hand: ["iron_helmet", 1, 0, 7, null], head: ["iron_helmet", 1, 0, 8, null], main: null},
        keep: {hand: null, head: ["iron_helmet", 1, 0, 7, null], main: ["paper", 1, null, 8, null]},
        plain: {hand: ["iron_helmet", 1, 0, null, null], head: null, main: null},
      });
      expect.soft(await call("broken")).toEqual([["iron_chestplate", 1, 0, null, null], ["iron_helmet", 1, 5, 7, null], ["paper", 1, null, 9, null]]);
      // A mob's armor wears out, and one with less damage is another item.
      expect.soft(await call("worn")).toEqual([["iron_helmet", 1, 9, 7, null], null]);
      expect.soft(await call("save")).toEqual(["iron_helmet", 1, 5, 7, "Crown"]);
      bds = await bds.restart();
      expect.soft(await call("restarted")).toEqual(["iron_helmet", 1, 5, 7, "Crown"]);
    } finally { await bds.stop(); }
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 180_000);
