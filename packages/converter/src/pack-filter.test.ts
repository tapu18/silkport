import { expect, it } from "vitest";
import { blockedRecipeFiles } from "./blocked-recipes.ts";
import { newCollection } from "./datapack-collection.ts";
import { applyPackFilter } from "./pack-filter.ts";
import type { VanillaData } from "./vanilla-recipes.ts";

const types: Record<string, string> = { stick: "crafting_shaped", firework_rocket: "crafting_special_firework_rocket", stone: "smelting", slab: "stonecutting", axe: "smithing_transform", "brewing/awkward": "brewing" };
const vanilla: VanillaData = {
  recipes: new Map(Object.entries(types).map(([name, type]) => [name, { type: `minecraft:${type}` }])), itemTags: new Map(),
  files: [...Object.keys(types).map(name => `recipe/${name}.json`), "advancement/story/root.json", "advancement/recipes/misc/stick.json", "loot_table/blocks/stone.json", "tags/item/planks.json", "tags/function/x.json", "worldgen/noise/a.json"],
};
const LEGACY = 3700, BEFORE_BREWING = 4903, LATEST = 5023;

/** What the filter reports, as [reason, targets], and the recipe groups the output pack takes away. */
function filter(block: unknown[], version: number | undefined = LATEST, { lower = [] as string[], jar = true } = {}) {
  const collection = newCollection();
  for (const file of lower) { const [namespace, path] = file.split(":"); collection.lowerFiles.push({ namespace: namespace!, path: path! }); }
  applyPackFilter("p", { filter: { block } }, version, () => jar ? vanilla : undefined, collection);
  return { reports: collection.diagnostics.map(({ reason, error }) => [reason.replace("pack filter ", ""), error!.split(": 遮断ルール ")[0]]), blocked: [...collection.blockedRecipes].sort() };
}
const minecraft = (...paths: string[]) => paths.map(path => ({ namespace: "minecraft", path }));

it("reports a filter that only blocks vanilla advancements as information", () => {
  expect(filter(minecraft("advancement/.*"))).toEqual({ reports: [["vanilla advancements", "バニラの進捗"]], blocked: [] });
  expect(filter(minecraft("advancements/.*"), LEGACY)).toEqual({ reports: [["vanilla advancements", "バニラの進捗"]], blocked: [] });
  // The directory of another version blocks nothing.
  expect(filter(minecraft("^advancements/"))).toEqual({ reports: [], blocked: [] });
});

it("takes away the groups of vanilla recipes that a filter blocks whole", () => {
  const all = ["brewing", "cooking", "crafting", "smithing", "stonecutting"];
  expect(filter(minecraft("recipe/*")).blocked).toEqual(all);
  // Java had no brewing recipes a filter could block before 26.3.
  expect(filter(minecraft("recipe/*"), BEFORE_BREWING).blocked).toEqual(all.slice(1));
  expect(filter(minecraft("recipe/*", "recipes/*"), LEGACY)).toEqual({
    reports: [["vanilla recipes", "クラフト、かまど・焚き火、石切台、鍛冶台"], ["vanilla advancements", "バニラの進捗"]], blocked: all.slice(1),
  });
  expect(filter(minecraft("^recipe/brewing/")).blocked).toEqual(["brewing"]);
  expect(filter(minecraft("^recipe/stick"))).toEqual({ reports: [["vanilla recipes partial", "クラフト 2 件のうち 1 件"]], blocked: [] });
});

it("names what BE cannot block", () => {
  expect(filter(minecraft("^loot_table/", "^tags/"))).toEqual({ reports: [["unsupported", "バニラのタグ、バニラのルートテーブル"]], blocked: [] });
  expect(filter(minecraft("^tags/items/"), LEGACY).reports).toEqual([["unsupported", "バニラのタグ"]]);
  expect(filter([{ namespace: "demo" }], LATEST, { lower: ["demo:function/a.mcfunction", "demo:advancement/a.json", "demo:recipe/a.json", "other:function/a.mcfunction"] }).reports)
    .toEqual([["unsupported", "下位のデータパックの進捗、下位のデータパックの関数"]]);
  expect(filter([{ path: "(?i)recipe" }, 1]).reports).toEqual([["unsupported", "読み取れない規則"]]);
});

it("does not guess without the game's files", () => {
  expect(filter(minecraft("advancements/*"), LEGACY, { jar: false }).reports).toEqual([["vanilla advancements", "バニラの進捗"]]);
  for (const path of ["recipe/.*", "advancement|recipe"]) expect(filter(minecraft(path), LATEST, { jar: false })).toEqual({ reports: [["unsupported", "server.jar がなく、バニラの何を遮断するかを確認していない"]], blocked: [] });
});

it("replaces each vanilla recipe of a group once", () => {
  const files = blockedRecipeFiles(["crafting", "cooking"]).map(file => Object.values(file)[1].description.identifier as string);
  expect(files).toEqual(expect.arrayContaining(["minecraft:stick", "minecraft:WorkBench_recipeId", "minecraft:furnace_iron_ore"]));
  expect(new Set(files).size).toBe(files.length);
  expect(files.some(id => id.includes("brew_"))).toBe(false);
  expect(blockedRecipeFiles([])).toEqual([]);
});
