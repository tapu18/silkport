import { MappingLookup } from "@je2be/core";
import { expect, it } from "vitest";
import { convertRecipes, craftedRoutes, craftingRecipe, recipeLockItem } from "./recipes.ts";
import type { VanillaRecipes } from "./vanilla-recipes.ts";

const items = ["stick", "flint", "brick", "diamond", "paper", "gunpowder", "oak_planks", "birch_planks", "gold_block", "iron_sword", "water_bucket", "potion", "red_dye", "leather_boots", "short_grass", "iron_chain", "turtle_scute"]
  .map(id => ({ javaId: `minecraft:${id}`, bedrockId: `minecraft:${id}` }));
const mappings = new MappingLookup({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [],
  items: [...items, { javaId: "minecraft:red_bed", bedrockId: "minecraft:bed", data: 14 }, { javaId: "minecraft:blue_bed", bedrockId: "minecraft:bed", data: 11 }] });
const vanilla: VanillaRecipes = {
  recipes: new Map<string, unknown>([
    ["stick", { type: "minecraft:crafting_shaped", key: { "#": "#minecraft:planks" }, pattern: ["#", "#"], result: { id: "minecraft:stick" } }],
    ["gold_ingot", { type: "minecraft:crafting_shapeless", ingredients: ["minecraft:gold_block"], result: { id: "minecraft:gold_ingot" } }],
    ["iron_chain", { type: "minecraft:crafting_shaped", key: { D: "minecraft:diamond", P: "minecraft:paper" }, pattern: ["D", "P"], result: { id: "minecraft:iron_chain" } }],
    ["repair_item", { type: "minecraft:crafting_special_repairitem" }],
    ["boots", { type: "minecraft:crafting_dye", target: "minecraft:leather_boots", dye: "#minecraft:dyes", result: { id: "minecraft:leather_boots" } }],
    ["firework_rocket", { type: "minecraft:crafting_special_firework_rocket", shell: "minecraft:paper", fuel: "minecraft:gunpowder", star: "minecraft:firework_star", result: {} }],
  ]),
  itemTags: new Map([["planks", ["minecraft:oak_planks", "minecraft:birch_planks"]], ["logs", ["#minecraft:oak_logs"]], ["dyes", ["minecraft:red_dye"]], ["enchantable/durability", ["minecraft:iron_sword"]]]),
};
const m = (id: string) => id.startsWith("#") ? `#minecraft:${id.slice(1)}` : `minecraft:${id}`;
const loose = (ingredients: string[], result: object = { id: "minecraft:diamond" }) => ({ type: "minecraft:crafting_shapeless", ingredients: ingredients.map(m), result });
const grid = (pattern: string[], key: Record<string, string>) => ({ type: "crafting_shaped", pattern, key: Object.fromEntries(Object.entries(key).map(([k, v]) => [k, m(v)])), result: { id: "minecraft:diamond" } });
function convert(raw: Record<string, unknown>, { version = "26.3", tags = [] as string[], game = vanilla as VanillaRecipes | null } = {}) {
  const sources = new Map(Object.entries(raw).map(([id, value]) => [id, { pack: "p", path: id, file: id, version, raw: value }]));
  const { recipes, problems } = convertRecipes(sources, new Set(tags), mappings, game ?? undefined);
  return { ...recipes, files: Object.fromEntries(recipes.files) as Record<string, Record<string, unknown>>, problems: Object.fromEntries(problems.map(one => [one.path, one.error])) };
}

it("writes shaped and shapeless recipes with an unlock condition no player meets", () => {
  const { files, known, problems } = convert({
    "a:bed": loose(["brick", "brick", "flint"], { id: "minecraft:red_bed", count: 3 }),
    "a:grid": grid(["   ", " F ", " BF"], { F: "flint", B: "brick" }),
  });
  expect(problems).toEqual({});
  expect(known).toEqual({ "a:bed": true, "a:grid": true });
  expect(files["a:bed"]).toEqual({ format_version: "1.21.0", "minecraft:recipe_shapeless": {
    description: { identifier: "a:bed" }, tags: ["crafting_table"], unlock: [{ item: recipeLockItem }],
    ingredients: [{ item: "minecraft:brick" }, { item: "minecraft:brick" }, { item: "minecraft:flint" }], result: { item: "minecraft:bed", data: 14, count: 3 } } });
  expect(files["a:grid"]!["minecraft:recipe_shaped"]).toMatchObject({ pattern: ["A ", "CD"], key: { A: { item: "minecraft:flint" }, C: { item: "minecraft:brick" }, D: { item: "minecraft:flint" } } });
});

it("reads the older formats only in their versions", () => {
  const legacy = { type: "minecraft:crafting_shapeless", ingredients: [{ item: "minecraft:flint" }, [{ item: "brick" }], { tag: "minecraft:planks" }], result: { item: "minecraft:diamond", count: 2 } };
  expect(convert({ "a:a": legacy }, { version: "1.20.4" }).files["a:a"]!["minecraft:recipe_shapeless"]).toMatchObject({
    ingredients: [{ item: "minecraft:flint" }, { item: "minecraft:brick" }, { tag: "minecraft:planks" }], result: { item: "minecraft:diamond", count: 2 } });
  expect(convert({ "a:a": { ...legacy, result: { id: "minecraft:diamond" } } }, { version: "1.21.1" }).known).toEqual({ "a:a": true });
  expect(convert({ "a:a": legacy }).known).toEqual({ "a:a": false });
  expect(convert({ "a:a": loose(["flint", "brick"]) }, { version: "1.21.1" }).known).toEqual({ "a:a": false });
});

it("gives the reason for each definition it leaves out", () => {
  const { files, known, problems } = convert({
    "a:named": loose(["flint", "brick"], { id: "minecraft:stick", components: { "minecraft:item_name": "x", "minecraft:custom_data": {}, "!minecraft:rarity": {} } }),
    "a:water": loose(["water_bucket", "flint"]), "a:potion": loose(["paper", "brick"], { id: "minecraft:potion" }),
    "a:choice": { ...loose([]), ingredients: [["minecraft:flint", "minecraft:brick"]] }, "a:tag": loose(["#dyes", "brick"]),
    "a:unknown": loose(["nothing", "brick"]), "a:cook": { type: "minecraft:smelting", ingredient: "minecraft:flint" },
    "a:key": grid(["F"], { F: "flint", B: "brick" }), "a:json": undefined, "minecraft:stick": loose(["flint"]),
  });
  expect(files).toEqual({});
  expect(Object.values(known)).not.toContain(true);
  for (const [id, text] of Object.entries({ "a:named": "minecraft:rarity の除去", "a:water": "空の容器", "a:potion": "結果 minecraft:potion", "a:choice": "複数の候補", "a:tag": "#minecraft:dyes",
    "a:unknown": "minecraft:nothing", "a:cook": "minecraft:smelting", "a:key": "記号", "a:json": "JSON", "minecraft:stick": "上書き" })) expect(problems[id], id).toContain(text);
});

it("leaves out recipes that share a grid with another recipe", () => {
  const overlapping = (raw: Record<string, unknown>) => convert(raw).problems;
  expect(overlapping({ "a:x": loose(["gold_block"]) })["a:x"]).toContain("minecraft:gold_ingot");
  expect(overlapping({ "a:x": grid(["P", "P"], { P: "oak_planks" }) })["a:x"]).toContain("minecraft:stick");
  expect(overlapping({ "a:x": loose(["birch_planks", "oak_planks"]) })["a:x"]).toContain("minecraft:stick");
  expect(overlapping({ "a:x": loose(["iron_sword", "iron_sword"]) })["a:x"]).toContain("minecraft:repair_item");
  expect(overlapping({ "a:x": loose(["red_dye", "leather_boots", "red_dye"]) })["a:x"]).toContain("minecraft:boots");
  expect(overlapping({ "a:x": loose(["gunpowder", "paper"]) })["a:x"]).toContain("minecraft:firework_rocket");
  // Two packs' recipes, one of which is not convertible itself, and a mirrored pattern.
  expect(Object.keys(overlapping({ "a:x": loose(["flint", "brick"]), "b:y": loose(["brick", "flint"], { id: "minecraft:stick", components: { a: 1 } }) }))).toEqual(["a:x", "b:y"]);
  expect(Object.keys(overlapping({ "a:x": grid(["FB"], { F: "flint", B: "brick" }), "b:y": grid(["BF"], { F: "flint", B: "brick" }) }))).toEqual(["a:x", "b:y"]);
  expect(overlapping({ "a:x": grid(["PP"], { P: "oak_planks" }), "a:y": loose(["iron_sword", "flint"]), "a:z": loose(["paper", "paper", "gunpowder"]),
    "a:v": grid(["F", "B"], { F: "flint", B: "brick" }), "a:w": grid(["B", "F"], { F: "flint", B: "brick" }) })).toEqual({});
});

it("does not pass a tag through when a pack changes it or a tag inside it", () => {
  const raw = { "a:p": loose(["#planks", "flint"]), "a:l": loose(["#logs", "flint"]) };
  expect(convert(raw).known).toEqual({ "a:l": true, "a:p": true });
  expect(convert(raw, { tags: ["minecraft:oak_logs"] }).known).toEqual({ "a:l": false, "a:p": true });
  expect(convert(raw, { tags: ["demo:other"] }).known).toEqual({ "a:l": true, "a:p": true });
});

it("converts but reports when the game's own recipes are not installed", () => {
  const { known, problems } = convert({ "a:x": loose(["gold_block"]) }, { game: null });
  expect(known).toEqual({ "a:x": true });
  expect(problems["a:x"]).toContain("確認していない");
});

it("reads what a recipe takes and makes for recipe_crafted, or says why it is not detected (#1633)", () => {
  const raw: Record<string, unknown> = { "a:pack": loose(["flint", "brick"], { id: "minecraft:diamond", count: 3 }), "a:left_out": loose(["water_bucket", "flint"]) };
  const sources = new Map(Object.entries(raw).map(([id, value]) => [id, { pack: "p", path: id, file: id, version: "26.3", raw: value }]));
  const { recipes: { known } } = convertRecipes(sources, new Set(), mappings, vanilla);
  const read = (id: string, game: VanillaRecipes | undefined = vanilla) => craftingRecipe(id, sources, known, mappings, game);
  const planks = ["minecraft:oak_planks", "minecraft:birch_planks"];
  expect(read("a:pack")).toEqual({ cells: [["minecraft:flint"], ["minecraft:brick"]], result: { id: "minecraft:diamond", count: 3 } });
  expect(read("minecraft:stick")).toEqual({ cells: [planks, planks], result: { id: "minecraft:stick", count: 1 } });
  expect(read("a:left_out")).toBe("recipe a:left_out is not converted");
  expect(read("a:none")).toBe("recipe a:none does not exist");
  expect(read("minecraft:boots")).toContain("only shaped and shapeless");
  // gold_ingot is not in this test's table.
  expect(read("minecraft:gold_ingot")).toContain("the result has no item ID");
  expect(craftingRecipe("minecraft:stick", new Map(), {}, mappings, undefined)).toBe("recipe minecraft:stick is unknown without server.jar");
  // The names of the source version (#1680).
  const old = new Map([["a:old", { pack: "p", path: "a:old", file: "a:old", version: "1.20.2", raw: { type: "minecraft:crafting_shapeless", ingredients: [{ item: "minecraft:grass" }], result: { item: "minecraft:grass", count: 2 } } }]]);
  expect(craftingRecipe("a:old", old, { "a:old": true }, mappings, vanilla)).toEqual({ cells: [["minecraft:short_grass"]], result: { id: "minecraft:short_grass", count: 2 } });
});

it.each([["scute", "turtle_scute", "1.20.4", "1.20.5"], ["chain", "iron_chain", "1.20.4", "1.21.9"]])("reads %s in recipes as %s up to Java %s (#1461)", (old, current, last, next) => {
  const recipe = (version: string) => ({ "a:x": { type: "minecraft:crafting_shapeless",
    ingredients: [version === "1.21.9" ? `minecraft:${old}` : { item: `minecraft:${old}` }], result: { [version === last ? "item" : "id"]: old, count: 2 } } });
  const read = convert(recipe(last), { version: last });
  expect(read.problems).toEqual({});
  expect(read.files["a:x"]!["minecraft:recipe_shapeless"]).toMatchObject({ ingredients: [{ item: `minecraft:${current}` }], result: { item: `minecraft:${current}`, count: 2 } });
  expect(convert(recipe(next), { version: next }).problems).toEqual({ "a:x": `a:x: 結果 minecraft:${old}: BE に同じアイテムがない` });
});

it("reads the item names of the source version in ingredients and results (#1680)", () => {
  const recipes = { "a:in": { type: "minecraft:crafting_shapeless", ingredients: [{ item: "minecraft:grass" }], result: { item: "minecraft:flint" } },
    "a:out": { type: "minecraft:crafting_shaped", pattern: ["B"], key: { B: { item: "minecraft:brick" } }, result: { item: "grass", count: 2 } } };
  const old = convert(recipes, { version: "1.20.2" });
  expect(old.problems).toEqual({});
  expect(old.files["a:in"]!["minecraft:recipe_shapeless"]).toMatchObject({ ingredients: [{ item: "minecraft:short_grass" }] });
  expect(old.files["a:out"]!["minecraft:recipe_shaped"]).toMatchObject({ result: { item: "minecraft:short_grass", count: 2 } });
  // Java 1.20.3 does not load these.
  expect(convert(recipes, { version: "1.20.3" }).problems).toEqual({ "a:in": "a:in: 材料 minecraft:grass: BE に同じアイテムがない", "a:out": "a:out: 結果 minecraft:grass: BE に同じアイテムがない" });
});

it("leaves components of a result to the runtime when the ingredients tell the recipe (#1640)", () => {
  const marked = (id: string, count = 1) => ({ id: `minecraft:${id}`, count, components: { "minecraft:custom_data": { mark: 1 } } });
  const raw = { "a:mark": loose(["flint", "brick"], marked("diamond", 2)), "a:plain": loose(["flint", "brick", "paper"], { id: "minecraft:diamond" }), "a:other": loose(["paper"], { id: "minecraft:diamond" }) };
  const { files, known, problems, results } = convert(raw);
  expect(known).toEqual({ "a:mark": true, "a:other": true, "a:plain": true });
  expect(files["a:mark"]!["minecraft:recipe_shapeless"]).toMatchObject({ result: { item: "minecraft:diamond", count: 2 } });
  // The grid of a:plain also holds what a:mark takes, so the runtime has to know both.
  expect(results).toEqual([
    ["a:mark", { cells: [["minecraft:flint"], ["minecraft:brick"]], result: { id: "minecraft:diamond", count: 2 } }, { pools: [{ rolls: 1, entries: [{ kind: "item", id: "minecraft:diamond", functions: [expect.objectContaining({ kind: "set" })] }] }] }],
    ["a:plain", { cells: [["minecraft:flint"], ["minecraft:brick"], ["minecraft:paper"]], result: { id: "minecraft:diamond", count: 1 } }],
  ]);
  expect(Object.keys(problems)).toEqual(["a:mark"]);
  expect(problems["a:mark"]).toContain("コンポーネント（custom_data）");
});

it("takes the place of a vanilla recipe with the same grid and item, and refuses what the ingredients cannot tell (#1640)", () => {
  const components = { "minecraft:custom_data": { mark: 1 } };
  const sticks = (item: string, count?: number) => ({ ...grid(["P", "P"], { P: item }), result: { id: "minecraft:stick", ...(count && { count }), components } });
  const twin = convert({ "a:x": sticks("#planks") });
  expect(twin.known).toEqual({ "a:x": true });
  expect(twin.problems["a:x"]).toContain("minecraft:stick と材料も品も同じ");
  // Another count, a part of the vanilla ingredients, and another shape of the same ingredients.
  expect(convert({ "a:x": sticks("#planks", 2) }).problems["a:x"]).toContain("どちらの結果");
  expect(convert({ "a:x": sticks("oak_planks") }).problems["a:x"]).toContain("どちらの結果");
  expect(convert({ "a:x": { ...grid(["PP"], { P: "oak_planks" }), result: { id: "minecraft:stick", components } } }).problems["a:x"]).toContain("見分けられない");
  expect(convert({ "a:x": loose(["flint", "brick"], { id: "minecraft:diamond", components }), "a:y": loose(["flint", "brick", "brick"]) }).known).toEqual({ "a:x": false, "a:y": true });
  // Dyeing returns the boots that lie in the grid.
  expect(convert({ "a:x": loose(["leather_boots"], { id: "minecraft:leather_boots", components }) }).problems["a:x"]).toContain("minecraft:boots");
});

it("compares results in the current item names (#1640)", () => {
  const chain = (pattern: string[]) => ({ type: "minecraft:crafting_shaped", pattern, key: { D: { item: "minecraft:diamond" }, P: { item: "minecraft:paper" } }, result: { id: "minecraft:chain", components: { "minecraft:custom_data": { mark: 1 } } } });
  const twin = convert({ "a:x": chain(["D", "P"]) }, { version: "1.20.5" });
  expect(twin.known).toEqual({ "a:x": true });
  expect(twin.problems["a:x"]).toContain("minecraft:iron_chain と材料も品も同じ");
  expect(convert({ "a:x": chain(["DP"]) }, { version: "1.20.5" }).problems["a:x"]).toContain("見分けられない");
});

it("only compares with BE's built-in recipes when a pack filter blocks the vanilla ones (#1719)", () => {
  const source = (raw: object) => ({ pack: "p", path: "p", file: "p", version: "26.3", raw });
  const { recipes, problems } = convertRecipes(new Map([
    ["a:gold", source(loose(["gold_block"]))], ["a:rocket", source(loose(["gunpowder", "paper"]))], ["minecraft:stick", source(loose(["flint"]))],
  ]), new Set(), mappings, vanilla, new Set(["crafting"]));
  expect(recipes.known).toEqual({ "a:gold": true, "a:rocket": false, "minecraft:stick": false });
  expect(problems.map(({ error }) => error)).toEqual([expect.stringContaining("minecraft:firework_rocket"), expect.stringContaining("BE では作れない")]);
});

it("collects the recipes of minecraft.crafted items and the ways the runtime does not see (#2181)", () => {
  const game: VanillaRecipes = { ...vanilla, recipes: new Map([...vanilla.recipes,
    ["stick_cut", { type: "minecraft:stonecutting", ingredient: "minecraft:oak_planks", result: { id: "minecraft:stick" } }],
    ["brick", { type: "minecraft:smelting", ingredient: "minecraft:flint", result: { id: "minecraft:brick" } }],
    ["brick_fire", { type: "minecraft:campfire_cooking", ingredient: "minecraft:flint", result: { id: "minecraft:brick" } }],
    ["trim", { type: "minecraft:smithing_trim", base: "minecraft:iron_sword", template: "minecraft:flint", addition: "minecraft:diamond" }],
  ]) };
  const routes = (needs: string[] | "all", raw: Record<string, unknown> = {}, { blocked = [] as "crafting"[], read: installed = game as VanillaRecipes | null, version = "26.3" } = {}) => {
    const read = installed ?? undefined, sources = new Map(Object.entries(raw).map(([id, value]) => [id, { pack: "p", path: id, file: id, version, raw: value }]));
    const { recipes: { known } } = convertRecipes(sources, new Set(), mappings, read);
    return craftedRoutes(needs === "all" ? needs : new Set(needs), { sources, known, blocked: new Set(blocked), mappings, vanilla: read });
  };
  const planks = ["minecraft:oak_planks", "minecraft:birch_planks"];
  const vanillaStick = ["minecraft:stick", { cells: [planks, planks], result: { id: "minecraft:stick", count: 1 } }];
  const pack = loose(["flint", "brick"], { id: "minecraft:stick", count: 3 });
  expect(routes(["stick"], { "a:stick": pack, "a:lost": loose(["water_bucket", "flint"], { id: "minecraft:stick" }), "a:other": loose(["paper"]) })).toEqual({
    table: { items: [["minecraft:stick", "stick"]], recipes: [["a:stick", { cells: [["minecraft:flint"], ["minecraft:brick"]], result: { id: "minecraft:stick", count: 3 } }], vanillaStick] },
    routes: [{ item: "stick", counted: true, missed: { crafting: ["a:lost"], stonecutting: ["minecraft:stick_cut"] } }],
  });
  // A pack filter took the vanilla recipe away, and a pack replaced the other one.
  expect(routes(["stick"], { "minecraft:stick_cut": {} }, { blocked: ["crafting"] })).toEqual({ table: { items: [], recipes: [] }, routes: [{ item: "stick", counted: false, missed: {} }] });
  // Campfires drop what they cook. Dyeing, repairing and trimming return an item that Java counts.
  expect(routes(["brick", "iron_sword", "leather_boots", "flint"]).routes).toEqual([
    { item: "brick", counted: false, missed: { cooking: ["minecraft:brick"] } }, { item: "flint", counted: false, missed: {} },
    { item: "iron_sword", counted: false, missed: { crafting: ["minecraft:repair_item"], smithing: ["minecraft:trim"] } },
    { item: "leather_boots", counted: false, missed: { crafting: ["minecraft:boots"] } }]);
  // Recipes of older versions name the item alone.
  expect(routes(["brick"], { "a:cook": { type: "smelting", ingredient: { item: "flint" }, result: "brick" } }, { version: "1.20.4" }).routes).toMatchObject([{ missed: { cooking: ["a:cook", "minecraft:brick"] } }]);
  expect(routes(["stick"], {}, { read: null }).routes).toEqual([{ item: "stick", counted: false, missed: {}, unread: true }]);
  const all = routes("all");
  expect(all.routes).toMatchObject([{ counted: true, missed: { cooking: ["minecraft:brick"] } }]);
  expect(all.table.items).toContainEqual(["minecraft:iron_chain", "iron_chain"]);
  expect(routes([])).toEqual({ table: { items: [], recipes: [] }, routes: [] });
});
