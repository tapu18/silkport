// #1796: 落とし方ごとに、Java のアイテムの Thrower・Owner・PickupDelay・Age を、最初に見た tick 関数で読む。
// 捨てるキーと画面の操作は実際のクライアントのパケットで送る。JE2BE_THROWER_RESULTS=1 を付けると results.java.json を書き直す。
import { readFileSync, writeFileSync } from "node:fs";
import { JavaClient, JavaServer } from "@je2be/bridge";
import { expect, it } from "vitest";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";

const resultsFile = new URL("./results.java.json", import.meta.url), name = "Probe";
const datapack = {
  functions: {
    "t:tick": ["execute as @e[type=item,tag=!seen] run function t:new"],
    "t:new": ["tag @s add seen", "data modify storage t: log append from entity @s {}", "execute on origin run data modify storage t: log[-1].origin set from entity @s UUID"],
  },
  functionTags: { "minecraft:tick": { values: ["t:tick"] } },
};

it("records which ways to drop an item name the thrower in Java", async () => {
  const java = await startScenarioJava(datapack, undefined, JavaServer.start);
  let client: JavaClient | undefined;
  try {
    const run = (command: string) => java.exec(command);
    await run("fill 0 79 0 20 79 20 stone");
    await run("whitelist off");
    client = await JavaClient.join(java.port, name);
    const player = client;
    await run(`gamemode survival ${name}`);
    await loadScenarioDatapack(java, datapack, []);
    const field = async (path: string) => /contents: (.*)$/s.exec(await run(`data get storage t: log[0].${path}`))?.[1];
    const results: Record<string, unknown> = {};
    const full = Array.from({ length: 35 }, (_, i) => `item replace entity ${name} ${i < 8 ? `hotbar.${i + 1}` : `inventory.${i - 8}`} with wooden_sword`);
    const trial = async (title: string, act: () => unknown, { fill = false, table = false } = {}) => {
      await run("kill @e[type=item]");
      await run(`clear ${name}`);
      await run(`tp ${name} 8.5 80 8.5 0 0`);
      await run(`item replace entity ${name} hotbar.0 with stick 4`);
      if (fill) for (const command of full) await run(command);
      await run(`setblock 8 80 10 ${table ? "crafting_table" : "air"}`);
      await java.waitGameTicks(5);
      if (table) await player.openBlock([8, 80, 10]);
      await run("data modify storage t: log set value []");
      await act();
      await java.waitGameTicks(5);
      const uuid = /\[I;.*\]/.exec(await run(`data get entity ${name} UUID`))?.[0];
      const who = async (path: string) => { const value = await field(path); return value === undefined ? null : value === uuid ? "player" : value; };
      results[title] = { thrower: await who("Thrower"), origin: await who("origin"), owner: await who("Owner"), delay: await field("PickupDelay"), age: await field("Age") };
    };
    await trial("drop key, the stack", () => player.drop());
    await trial("drop key, one item", () => player.drop(false));
    await trial("cursor out of the screen", () => { player.click(37); player.dropCursor(); }, { table: true });
    await trial("throw a slot of the screen", () => player.click(37, "throw"), { table: true });
    await trial("close with a full inventory", async () => {
      player.click(37); player.click(1);
      await java.waitGameTicks(2);
      await run(`item replace entity ${name} hotbar.0 with wooden_sword`);
      player.closeScreen();
    }, { table: true, fill: true });
    await trial("give with a full inventory", () => run(`give ${name} diamond 3`), { fill: true });
    await trial("summon", () => run('summon item 8.5 80 4.5 {Item:{id:"minecraft:stick",count:1}}'));
    await trial("a block broken by a command", () => run("setblock 8 80 10 air destroy"), { table: true });
    // Nothing respawns this client, so it comes last.
    await trial("death", () => run(`kill ${name}`));
    if (process.env.JE2BE_THROWER_RESULTS) writeFileSync(resultsFile, JSON.stringify(results, null, 2) + "\n");
    expect(results).toEqual(JSON.parse(readFileSync(resultsFile, "utf8")));
  } finally {
    client?.leave();
    await java.stop();
  }
}, 240_000);
