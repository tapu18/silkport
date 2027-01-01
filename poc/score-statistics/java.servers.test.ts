import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JavaClient, JavaServer } from "@je2be/bridge";
import { expect, it } from "vitest";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { craftDatapack, craftTrials } from "../../packages/bridge/src/scenario/runtime-host/recipe-crafted.ts";
import { damageAt, damageNames, damageTrials, HELD_TICKS, jumpAt, jumpBlocks, jumpTrials } from "./trials.ts";

const file = fileURLToPath(new URL("./results.java.json", import.meta.url));
const custom = ["damage_taken", "damage_absorbed", "damage_resisted", "jump"];
const crafted = ["stick", "crafting_table", "golden_shovel", "emerald", "stone"];

function record(part: string, value: unknown): void {
  const saved = process.env.JE2BE_RECORD === "1" ? (() => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; } })() : undefined;
  if (saved) writeFileSync(file, JSON.stringify({...saved, [part]: value}, null, 1) + "\n");
  expect(value).toEqual(JSON.parse(readFileSync(file, "utf8"))[part]);
}
async function scoresOf(java: JavaServer, holder: string): Promise<Record<string, number>> {
  const found = (await java.dump({scores: true})).scores!.flatMap(({objective, scores}) => scores.filter(s => s.participant.toLowerCase() === holder.toLowerCase() && s.score !== 0).map(s => [objective, s.score] as const));
  return Object.fromEntries(found.sort(([a], [b]) => a.localeCompare(b)));
}

it("records damage and jump statistics of Carpet players (#2055)", async () => {
  // RCON commands arrive some ticks apart, so a schedule ends what is held for a fixed time.
  const J = (name: string) => `jb2055j${(jumpTrials as readonly string[]).indexOf(name)}`;
  const pack = {functions: {
    "probe:hold": [...["held", "water"].map(name => `player ${J(name)} jump continuous`), `schedule function probe:release ${HELD_TICKS}t`],
    "probe:release": ["held", "water"].map(name => `player ${J(name)} stop`),
  }};
  const java = await startScenarioJava(pack, undefined, JavaServer.startCarpet);
  try {
    const run = (command: string) => java.exec(command);
    await run("difficulty normal");
    // Slimes of the flat world would attack the players.
    await run("gamerule spawn_mobs false");
    for (const id of custom) await run(`scoreboard objectives add ${id} minecraft.custom:minecraft.${id}`);
    for (const block of jumpBlocks()) expect(await run(block.replace("SLIME", "slime_block").replace("SLAB", "oak_slab"))).toMatch(/^(Changed the block|Successfully filled)/);
    // Carpet takes the profile of a real account that has the name, with its capitals.
    const D = (name: string) => `jb2055d${damageNames.indexOf(name)}`;
    for (const name of damageNames) await java.spawnFakePlayer(D(name), damageAt(name));
    for (const name of jumpTrials) await java.spawnFakePlayer(J(name), jumpAt(name));
    await run("gamemode survival @a");
    await run(`gamemode creative ${D("creative")}`);
    await run(`gamemode creative ${J("creative")}`);
    await loadScenarioDatapack(java, pack, []);
    // Players that have just joined take no damage.
    await java.waitGameTicks(70);
    for (const [name, {armor, effect}] of Object.entries(damageTrials)) {
      if (armor) for (const [slot, piece] of [["head", "helmet"], ["chest", "chestplate"], ["legs", "leggings"], ["feet", "boots"]]) await run(`item replace entity ${D(name)} armor.${slot} with diamond_${piece}`);
      if (effect) await run(`effect give ${D(name)} ${effect[0]} 1000 ${effect[1]}`);
    }
    const [cx, cy, cz] = damageAt("by_cow");
    await run(`summon cow ${cx} ${cy} ${cz + 3} {NoAI:1b,Tags:["attacker"]}`);
    await java.waitGameTicks(5);
    for (const id of custom) await run(`scoreboard players set @a ${id} 0`);
    for (const [name, {amounts, type, by}] of Object.entries(damageTrials)) for (const amount of amounts) await run(`damage ${D(name)} ${amount} ${type}${by ? " by @e[tag=attacker,limit=1]" : ""}`);
    await run(`kill ${D("kill")}`);
    const up = (name: "drop" | "slime", height: number) => { const [x, y, z] = jumpAt(name); return run(`tp ${J(name)} ${x} ${y + height} ${z}`); };
    const [fx, fy, fz] = damageAt("fall");
    await run(`tp ${D("fall")} ${fx} ${fy + 10} ${fz}`);
    await up("drop", 3);
    await up("slime", 6);
    await run(`effect give ${J("jump_boost")} jump_boost 1000 2`);
    await run(`effect give ${J("levitation")} levitation 1 5`);
    await run(`player ${J("step_up")} look south`);
    await run(`player ${J("step_up")} move forward`);
    for (const name of ["once", "three", "low_ceiling", "jump_boost", "creative"]) await run(`player ${J(name)} jump once`);
    await run("function probe:hold");
    for (let i = 0; i < 2; i++) { await java.waitGameTicks(20); await run(`player ${J("three")} jump once`); }
    await java.waitGameTicks(HELD_TICKS - 40);
    await run(`player ${J("step_up")} stop`);
    await java.waitGameTicks(60);
    const results: Record<string, Record<string, number>> = {};
    for (const name of damageNames) results[`damage ${name}`] = await scoresOf(java, D(name));
    for (const name of jumpTrials) results[`jump ${name}`] = await scoresOf(java, J(name));
    console.log(JSON.stringify(results));
    record("players", results);
  } finally { await java.stop(); }
}, 180_000);

it("records what a crafting player adds to minecraft.crafted (#2055)", async () => {
  const java = await startScenarioJava(craftDatapack, undefined, JavaServer.start), player = "CraftProbe";
  let client: JavaClient | undefined;
  try {
    const run = (command: string) => java.exec(command);
    await run("fill 0 79 0 20 79 20 stone");
    await run("whitelist off");
    // The reward functions of the shared data pack count in objectives named after items, so these need other names.
    for (const id of crafted) await run(`scoreboard objectives add made_${id} minecraft.crafted:minecraft.${id}`);
    client = await JavaClient.join(java.port, player);
    await run(`gamemode survival ${player}`);
    await loadScenarioDatapack(java, craftDatapack, []);
    const results: Record<string, Record<string, number>> = {};
    for (const [name, {items, screen, lay, take, instead}] of Object.entries(craftTrials)) {
      await run(`clear ${player}`);
      await run("kill @e[type=item]");
      await run(`tp ${player} 8.5 80 8.5`);
      await run("fill 7 80 10 9 81 10 air");
      for (const [slot, [id, count]] of items.entries()) await run(`item replace entity ${player} hotbar.${slot} with ${id} ${count}`);
      if (screen === "table") await run("setblock 8 80 10 crafting_table");
      await java.waitGameTicks(5);
      for (const id of crafted) await run(`scoreboard players set ${player} made_${id} 0`);
      if (screen === "table") await client.openBlock([8, 80, 10]);
      const [first, hotbar] = screen === "table" ? [1, 37] : [1, 36];
      for (const [slot, cell, count] of lay) {
        client.click(hotbar + slot);
        for (let i = 0; i < count; i++) client.click(first + cell, "right");
        client.click(hotbar + slot);
      }
      await java.waitGameTicks(2);
      if (typeof take === "string") client.click(0, take);
      else for (let i = 0; i < (take ?? 0); i++) client.click(0);
      if (typeof take === "number") client.click(hotbar + 5);
      if (instead === "give") await run(`give ${player} stick 4`);
      if (instead === "pickup") await run(`execute at ${player} run summon item ~ ~ ~ {Item:{id:"minecraft:stick",count:4}}`);
      if (instead === "crafter") {
        await run('setblock 8 80 10 crafter[orientation=north_up]{Items:[{Slot:0b,id:"minecraft:oak_planks",count:1},{Slot:3b,id:"minecraft:oak_planks",count:1}]}');
        await run("setblock 8 81 10 redstone_block");
        await java.waitGameTicks(20);
        await run(`tp @e[type=item] ${player}`);
      }
      if (instead === "furnace") {
        await run('setblock 8 80 10 furnace{Items:[{Slot:2b,id:"minecraft:stone",count:1}],RecipesUsed:{"minecraft:stone":1}}');
        await client.openBlock([8, 80, 10]);
        client.click(2, "shift");
      }
      await java.waitGameTicks(instead === "pickup" || instead === "crafter" ? 60 : 3);
      if (screen === "table" || instead === "furnace") client.closeScreen();
      await java.waitGameTicks(3);
      results[name] = Object.fromEntries(Object.entries(await scoresOf(java, player)).flatMap(([id, score]) => id.startsWith("made_") ? [[id.slice(5), score]] : []));
    }
    console.log(JSON.stringify(results));
    record("crafted", results);
  } finally {
    client?.leave();
    await java.stop();
  }
}, 180_000);
