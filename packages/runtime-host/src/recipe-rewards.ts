import { world } from "@minecraft/server";
import { recipeArgument, type ExecutionResult } from "@je2be/core/host";
import { attempt } from "./host-result.ts";

/**
 * Unlock the recipes of an advancement's reward for the player who achieved it (#1097). A recipe the player already has
 * counts no success in Bedrock, which is no failure here.
 */
export function unlockRecipes(id: string, recipes: readonly string[]): ExecutionResult {
  const result = attempt(() => {
    const player = world.getEntity(id);
    if (!player?.isValid) throw Error("player is unavailable");
    for (const recipe of recipes) player.runCommand(`recipe give @s ${recipeArgument(recipe)}`);
  });
  return result.ok ? {success: true, result: recipes.length} : {success: false, error: result.error.message};
}
