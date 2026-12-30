import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BedrockServer } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";
import { expect, it } from "vitest";
import { jsonLines, layFloorSource, waitForLog } from "../../bridge/src/poc-kit.ts";

// What a `kill` drops of the equipment that a summon gave, next to the loot of the type (#742). The comparison with Java is
// scenarios/datapack/kill-mob-equipment-drops.json. Bedrock drops what a fox and a saddled horse carry, not the gear of a
// zombie, and of an allay only what its inventory holds, not its hand.
type Row = {type: string; stored: boolean; tagged: number; worn: number; killed: number; drops: Record<string, number>[]};

it("drops only some of the equipment of killed mobs in BDS", async () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-mob-kill-drops-"));
  try {
    writeInitPack(root);
    const pack = join(root, "behavior_packs", "je2be_init"), main = join(pack, "scripts", "main.js");
    renameSync(main, join(pack, "scripts", "runtime.js"));
    writeFileSync(main, `
import { ItemStack, system, world } from "@minecraft/server";
import { RuntimeSession } from "./runtime.js";
${layFloorSource}
const gear = {
  zombie: [["Head", "slot.armor.head", "iron_helmet"], ["Mainhand", "slot.weapon.mainhand", "iron_sword"]],
  fox: [["Mainhand", "slot.weapon.mainhand", "emerald"]], allay: [["Mainhand", "slot.weapon.mainhand", "diamond"]],
  horse: [["Saddle", "slot.saddle", "saddle"]],
};
const at = Array.from({length: 16}, (_, i) => [4.5 + 12 * (i % 4), 100, 4.5 + 12 * Math.floor(i / 4)]);
const measure = async () => {
  const dimension = world.getDimension("overworld");
  const {host} = new RuntimeSession(undefined, undefined, {itemIds: ["iron_helmet", "iron_sword", "emerald", "diamond"].map(id => ["minecraft:" + id, "minecraft:" + id])}).state;
  await layFloor(dimension, "fill 0 99 0 47 99 47 stone");
  for (const [type, stored] of [["zombie"], ["fox"], ["allay"], ["allay", true], ["horse"]]) {
    const equipment = type === "horse" ? [] : gear[type].map(([slot, , item]) => ({slot, type: "minecraft:" + item, count: 1}));
    const mobs = at.map(position => {
      const summoned = host.summonEntity("minecraft:overworld", position, {type, rotation: [0, 0], tags: ["geared"], state: {persistent: true, equipment}});
      if (!summoned.success) throw Error(summoned.error);
      return world.getEntity(summoned.entity);
    });
    await system.waitTicks(1);
    const row = {type, stored: !!stored, tagged: mobs.filter(mob => mob.hasTag("geared")).length};
    if (type === "horse") {
      for (const mob of mobs) mob.getComponent("minecraft:tamemount").tame(false);
      await system.waitTicks(2);
      for (const mob of mobs) mob.runCommand("replaceitem entity @s slot.saddle 0 saddle");
    }
    if (stored) for (const mob of mobs) mob.getComponent("minecraft:inventory").container.setItem(0, new ItemStack("minecraft:diamond"));
    row.worn = mobs.filter(mob => gear[type].every(([, slot, item]) => mob.runCommand("testfor @s[hasitem={item=" + item + ",location=" + slot + "}]").successCount)).length;
    row.killed = mobs.filter(mob => host.killEntity(mob.id).success).length;
    await system.waitTicks(30);
    row.drops = at.map(() => ({}));
    for (const item of dimension.getEntities({type: "minecraft:item"})) {
      const {x, z} = item.location, i = Math.floor(x / 12) + 4 * Math.floor(z / 12), {typeId, amount} = item.getComponent("minecraft:item").itemStack;
      row.drops[i][typeId] = (row.drops[i][typeId] ?? 0) + amount;
      item.remove();
    }
    console.warn("MOB_KILL " + JSON.stringify(row));
  }
  // A helmet does not fit on the feet: the summon leaves the slot out and goes on.
  const refused = host.summonEntity("minecraft:overworld", at[0], {type: "zombie", rotation: [0, 0], tags: ["refused"], state: {persistent: true, equipment: [{slot: "Feet", type: "minecraft:iron_helmet", count: 1}, {slot: "Mainhand", type: "minecraft:iron_sword", count: 1}]}});
  const zombie = refused.success && world.getEntity(refused.entity);
  const holds = (item, slot) => zombie && zombie.runCommand("testfor @s[hasitem={item=" + item + ",location=" + slot + "}]").successCount;
  console.warn("MOB_REFUSED " + JSON.stringify({success: refused.success, tagged: zombie && zombie.hasTag("refused"), feet: holds("iron_helmet", "slot.armor.feet"), hand: holds("iron_sword", "slot.weapon.mainhand")}));
};
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id === "je2be:mob_kill") measure().then(() => console.warn("MOB_KILL_END"), error => console.warn("MOB_KILL_END " + error + error.stack));
});
`);
    const bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true});
    try {
      await bds.exec("gamerule doMobSpawning false");
      expect((await bds.exec("tickingarea add 0 100 0 47 100 47 mob_kill")).result?.successCount).toBe(1);
      bds.console("scriptevent je2be:mob_kill");
      const end = await waitForLog(bds.log, line => line.includes("MOB_KILL_END"), 90_000);
      const rows = jsonLines<Row>(bds.log, "MOB_KILL");
      expect(end).toMatch(/MOB_KILL_END$/);
      const loot = new Set(["minecraft:rotten_flesh", "minecraft:leather"]); // A random number of each.
      const gear = (drops: Row["drops"]) => drops.map(items => Object.entries(items).filter(([id]) => !loot.has(id)));
      const each = (...ids: string[]) => Array(16).fill(ids.map(id => ["minecraft:" + id, 1]));
      expect(rows.map(({drops, ...row}) => ({...row, gear: gear(drops)}))).toEqual([
        ["zombie", false, each()], ["fox", false, each("emerald")], ["allay", false, each()], ["allay", true, each("diamond")], ["horse", false, each("saddle")],
      ].map(([type, stored, gear]) => ({type, stored, tagged: 16, worn: 16, killed: 16, gear})));
      expect(jsonLines(bds.log, "MOB_REFUSED")).toEqual([{success: true, tagged: true, feet: 0, hand: 1}]);
    } finally { await bds.stop(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
}, 180_000);
