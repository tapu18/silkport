// The items of minecraft.crafted:<item>, which the runtime counts from the crafts it sees (#2181).
import type { CraftingRecipe } from "../features/advancement/crafting.ts";
import { usedLoss, type UsedLoss } from "./used-items.ts";

export type CraftedCriterion = `minecraft.crafted:minecraft.${string}`;
export interface CraftedItems {
  /** The Java item, without a namespace, of each Bedrock item ID that the recipes make. */
  items: [bedrock: string, java: string][];
  /** Every recipe for these items that a crafting grid can show. */
  recipes: [id: string, craft: CraftingRecipe][];
}

/** Items that share their Bedrock ID only with ones that no Bedrock recipe makes. */
const told = new Set(["arrow", "hopper_minecart"]);
/** Why the runtime does not count the crafts of a Java item, given without a namespace, or `undefined` when it does. */
export function craftedLoss(item: string): UsedLoss | undefined {
  const loss = usedLoss(item);
  return loss === "renamed" || loss === "shared" && !told.has(item) ? loss : undefined;
}
