// #1719: 接続クライアントで、filter が遮断するバニラのレシピを置き換えたパックの有無による、作業台と持ち物のクラフトの違いを測る。
// CI では流さない。実行方法は docs/findings/05-コマンドの意味の違い/1719-pack-filter.md。
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createDataPack } from "../../packages/bridge/src/poc-kit.ts";
import { blockedRecipeFiles } from "../../packages/converter/src/blocked-recipes.ts";
import { prepareClientServers } from "../protocol-client.ts";
import { CraftClient, gridStart, table } from "./craft-client.ts";

const name = "FilterProbe", lock = "je2be:recipe_lock";
const square: [number, number, number][] = [[0, 0, 1], [0, 1, 1], [0, 3, 1], [0, 4, 1]];
const trials: Record<string, { recipes: string[]; item: string; screen: "table" | "hand"; lay: [slot: number, cell: number, count: number][]; count?: number }> = {
  crafting_table: { recipes: ["minecraft:WorkBench_recipeId", "minecraft:WorkBench_recipeId_from_oak"], item: "oak_planks", screen: "table", lay: square },
  stick: { recipes: ["minecraft:stick"], item: "oak_planks", screen: "hand", lay: [[0, 0, 1], [0, 2, 1]], count: 4 },
  planks: { recipes: ["minecraft:oak_planks"], item: "oak_log", screen: "hand", lay: [[0, 0, 1]], count: 4 },
  pack_recipe: { recipes: ["probe:own"], item: "gold_block", screen: "table", lay: [[0, 0, 1]] },
};

function createPack(blocked: boolean): string {
  const pack = createDataPack();
  const own = { format_version: "1.21.0", "minecraft:recipe_shapeless": { description: { identifier: "probe:own" }, tags: ["crafting_table"], unlock: [{ item: lock }], ingredients: [{ item: "minecraft:gold_block" }], result: { item: "minecraft:emerald" } } };
  mkdirSync(join(pack, "items"));
  mkdirSync(join(pack, "recipes"));
  writeFileSync(join(pack, "items/lock.json"), JSON.stringify({ format_version: "1.21.0", "minecraft:item": { description: { identifier: lock, menu_category: { category: "none" } }, components: { "minecraft:icon": "paper" } } }));
  for (const [index, file] of [own, ...(blocked ? blockedRecipeFiles(["crafting"]) : [])].entries()) writeFileSync(join(pack, "recipes", `${index}.json`), JSON.stringify(file));
  return pack;
}

const servers = await prepareClientServers();
const { BedrockServer } = await import("../../packages/bridge/src/bedrock.ts");
const results: Record<string, Record<string, string>> = {};
try {
  for (const mode of ["vanilla", "blocked"] as const) {
    const pack = createPack(mode === "blocked"), found: Record<string, string> = results[mode] = {};
    try {
      // A refused craft leaves the ingredients in the grid, so each trial has its own server.
      for (const [trial, { recipes, item, screen, lay, count = 1 }] of Object.entries(trials)) for (const recipe of recipes) {
        const client = new CraftClient(name), server = await BedrockServer.start({ behaviorPacks: [pack], betaApis: false });
        try {
          const run = async (command: string) => { const reply = await server.exec(command); if (!reply.ok) throw Error(`${command}: ${reply.error}`); };
          await client.join(servers.port());
          await run(`gamemode survival ${name}`);
          await run("fill 6 -61 6 10 -61 12 stone");
          await run(`tp ${name} 8.5 -60 8.5`);
          await delay(1500);
          await run(`setblock ${table.x} ${table.y} ${table.z} ${screen === "table" ? "crafting_table" : "air"}`);
          await run(`replaceitem entity ${name} slot.hotbar 0 ${item} 8`);
          await delay(400);
          const first = gridStart[screen], laid: string[] = [];
          await client.open(screen);
          for (const [slot, cell, amount] of lay) laid.push(await client.move(slot, client.grid(first + cell), amount));
          const status = await client.craft(recipe, lay.map(([, cell]) => first + cell), 5, { result: count });
          found[`${trial}: ${recipe}`] = laid.every(one => one === "ok") ? status : `laid ${laid}`;
          console.log(mode, trial, recipe, found[`${trial}: ${recipe}`]);
        } finally { client.leave(); await server.stop(); }
      }
    } finally { rmSync(pack, { recursive: true, force: true }); }
  }
  writeFileSync(new URL("./results.filter.json", import.meta.url), JSON.stringify(results, null, 2) + "\n");
} finally { servers.dispose(); }
