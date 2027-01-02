// pack.mcmeta の filter が遮断したバニラのレシピを、BE でも作れないようにする（#1719）。
// 根拠は docs/findings/05-コマンドの意味の違い/1719-pack-filter.md。
import { readFileSync } from "node:fs";

/**
 * An item no player gets, defined in the output pack. BE needs an unlock condition, and `recipe give` changes nothing
 * for a recipe whose condition is `None`. Java never unlocks a pack recipe by itself.
 */
export const recipeLockItem = "je2be:recipe_lock";

/** Java's recipe types by the block that uses them. A pack filter is converted for a whole group. */
export type RecipeGroup = "crafting" | "stonecutting" | "cooking" | "smithing" | "brewing";
export type BedrockRecipeKind = "crafting" | "stonecutting" | "furnace" | "smithing_transform" | "brewing_mix" | "brewing_container";

export const recipeGroupNames: Record<RecipeGroup, string> = { crafting: "クラフト", stonecutting: "石切台", cooking: "かまど・焚き火", smithing: "鍛冶台", brewing: "醸造" };

export function recipeGroup(type: string): RecipeGroup | undefined {
  const name = type.replace(/^minecraft:/, "");
  return name.startsWith("crafting_") ? "crafting" : name === "stonecutting" ? "stonecutting" : name.startsWith("smithing_") ? "smithing" : name === "brewing" ? "brewing"
    : ["smelting", "blasting", "smoking", "campfire_cooking"].includes(name) ? "cooking" : undefined;
}

const kinds: Record<RecipeGroup, BedrockRecipeKind[]> = {
  crafting: ["crafting"], stonecutting: ["stonecutting"], cooking: ["furnace"], smithing: ["smithing_transform"], brewing: ["brewing_mix", "brewing_container"],
};

/**
 * No block offers a `deprecated` recipe, but BE refuses that tag for smithing. There, and for brewing, nobody has the ingredient.
 * Armor trims stay: BE only loads that recipe with real templates, armor and materials.
 */
const lock = recipeLockItem;
const bodies: Record<BedrockRecipeKind, [type: string, version: string, body: object]> = {
  crafting: ["shapeless", "1.21.0", { tags: ["deprecated"], unlock: [{ item: lock }], ingredients: [{ item: lock }], result: { item: lock } }],
  stonecutting: ["shapeless", "1.21.0", { tags: ["deprecated"], unlock: [{ item: lock }], ingredients: [{ item: lock }], result: { item: lock } }],
  furnace: ["furnace", "1.20.10", { tags: ["deprecated"], input: lock, output: lock }],
  smithing_transform: ["smithing_transform", "1.20.10", { tags: ["smithing_table"], template: lock, base: "minecraft:diamond_sword", addition: "minecraft:netherite_ingot", result: "minecraft:diamond_sword" }],
  brewing_mix: ["brewing_mix", "1.20.10", { tags: ["brewing_stand"], input: lock, reagent: lock, output: lock }],
  brewing_container: ["brewing_container", "1.20.10", { tags: ["brewing_stand"], input: lock, reagent: lock, output: lock }],
};

/** Definitions that take the place of the vanilla recipes with the same IDs. */
export function blockedRecipeFiles(groups: Iterable<RecipeGroup>): object[] {
  const ids = JSON.parse(readFileSync(new URL("./bedrock-recipe-ids.json", import.meta.url), "utf8")) as Record<BedrockRecipeKind, string[]>;
  return [...groups].sort().flatMap(group => kinds[group]).flatMap(kind => {
    const [type, version, body] = bodies[kind];
    return ids[kind].map(identifier => ({ format_version: version, [`minecraft:recipe_${type}`]: { description: { identifier }, ...body } }));
  });
}
