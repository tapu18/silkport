// BDS に入っているバニラのレシピの ID を種類ごとに集め、packages/converter/src/bedrock-recipe-ids.json を作る（#1719）。
// BDS の版を上げたら `node tools/bedrock-recipe-ids.ts` で作り直す。中身は ID だけで、材料や結果は入れない。
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { paths } from "../packages/bridge/src/paths.ts";
import type { BedrockRecipeKind } from "../packages/converter/src/blocked-recipes.ts";

export const bedrockRecipeIdsFile = fileURLToPath(new URL("../packages/converter/src/bedrock-recipe-ids.json", import.meta.url));

/** The files of a `.brarchive`: a count, then per file its name and where its text lies after the table. */
export function readArchive(path: string): string[] {
  const data = readFileSync(path), count = data.readUInt32LE(8), start = 16 + 256 * count;
  return Array.from({ length: count }, (_, index) => {
    const entry = 16 + 256 * index, offset = start + data.readUInt32LE(entry + 248);
    return data.toString("utf8", offset, offset + data.readUInt32LE(entry + 252));
  });
}

type Definition = { description: { identifier: string }; tags?: string[] };

function kindOf(type: string, tags: string[]): BedrockRecipeKind | undefined {
  // Mojang's own mark for a recipe that no block offers.
  if (tags.includes("deprecated")) return;
  switch (type.replace("minecraft:recipe_", "")) {
    case "furnace": return "furnace";
    case "smithing_transform": return "smithing_transform";
    // Nothing can replace the armor trim (blocked-recipes.ts).
    case "smithing_trim": return;
    case "brewing_mix": return "brewing_mix";
    case "brewing_container": return "brewing_container";
    // The cartography table has no recipes in Java.
    case "shaped": case "shapeless": return tags.includes("stonecutter") ? "stonecutting" : tags.includes("crafting_table") ? "crafting" : undefined;
    default: throw new Error(`unknown recipe type ${type}`);
  }
}

/** The archives of one kind in the vanilla packs, from the oldest version to the newest. */
export function vanillaArchives(kind: string, server = paths.bedrockServer): string[] {
  const root = join(server, "behavior_packs");
  const version = (name: string) => (name.split("_")[1] ?? "0").split(".").map(Number);
  const packs = readdirSync(root).filter(name => /^vanilla(?:_[\d.]+)?$/.test(name)).sort((a, b) => {
    const [x, y] = [version(a), version(b)];
    return [0, 1, 2].map(index => (x[index] ?? 0) - (y[index] ?? 0)).find(difference => difference) ?? 0;
  });
  return packs.map(pack => join(root, pack, "__brarchive", `${kind}.brarchive`)).filter(existsSync);
}

export function readBedrockRecipeIds(server = paths.bedrockServer): Record<BedrockRecipeKind, string[]> {
  // A newer pack replaces the recipe of the same ID.
  const kinds = new Map<string, BedrockRecipeKind | undefined>();
  for (const archive of vanillaArchives("recipes", server)) {
    for (const text of readArchive(archive)) {
      const json = JSON.parse(text.replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")) as Record<string, Definition>;
      const [type, definition] = Object.entries(json).find(([key]) => key !== "format_version")!;
      kinds.set(definition.description.identifier, kindOf(type, definition.tags ?? []));
    }
  }
  const ids: Record<BedrockRecipeKind, string[]> = { crafting: [], stonecutting: [], furnace: [], smithing_transform: [], brewing_mix: [], brewing_container: [] };
  for (const [id, kind] of kinds) if (kind) ids[kind].push(id);
  for (const list of Object.values(ids)) list.sort();
  return ids;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(bedrockRecipeIdsFile, JSON.stringify(readBedrockRecipeIds(), null, 1) + "\n");
