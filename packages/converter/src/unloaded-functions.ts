// Java 26.4 以降が、行の指すレシピ・ルートテーブルのために読み込まない関数を外す（#2191）。
// 根拠は docs/findings/05-コマンドの意味の違い/2191-unloaded-functions.md。
import { lootCommandNeeds, macroRecipePattern, needsKey, type CommandIR, type LoadReference, type LootNeeds, type MacroReferences } from "@je2be/core";
import { recipeGroup } from "./blocked-recipes.ts";
import type { DatapackCollection } from "./datapack-collection.ts";
import type { VanillaRecipes } from "./vanilla-recipes.ts";

/** A function line that names something Java looks up when it loads the function. */
export type LoadSite = { pack: string; path: string; command: string; /** The function the line is in. */ caller: string; named: LoadReference; /** Set for a macro line, which Java reads when the function is called. */ macro?: NonNullable<CommandIR["macro"]> };

/** Whether a recipe exists, or undefined for one of the game's own when they are not known. */
function recipeLookup({ recipeSources, blockedRecipes }: DatapackCollection, vanilla: VanillaRecipes | undefined): (id: string) => boolean | undefined {
  return id => {
    if (recipeSources.has(id)) return true;
    if (!id.startsWith("minecraft:")) return false;
    const own = vanilla?.recipes.get(id.slice("minecraft:".length)) as { type?: unknown } | undefined;
    if (!vanilla) return;
    const group = own && recipeGroup(String(own.type));
    return own !== undefined && !(group && blockedRecipes.has(group));
  };
}

/** Why `loot` cannot use this table. */
export const lootTableRefusal = (id: string, needs: readonly string[]): string => `ルートテーブル ${id} が、loot コマンドにない情報を使う: ${needs.join("、")}`;

/** The loot tables that no line of this world can use with `loot`, with the reason. */
export function refusedLootTables(files: LootNeeds): Map<string, string> {
  const prefix = needsKey("loot_table", "");
  return new Map([...files.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)).sort().flatMap(id => {
    const needs = lootCommandNeeds(id, files);
    return needs.length ? [[id, lootTableRefusal(id, needs)] as const] : [];
  }));
}

/** Why Java does not read a line that names this. */
function refusal({ kind, id }: LoadReference, known: (id: string) => boolean | undefined, lootTables: ReadonlyMap<string, string>): string | undefined {
  if (kind === "recipe") return known(id) === false ? `レシピ ${id} がない` : undefined;
  return lootTables.get(id);
}

/**
 * Take the functions away that Java does not load, with all that was collected from their lines, and report each. Returns what
 * the runtime has to know to fail the calls whose macro lines come to name such a thing.
 */
export function dropUnloadedFunctions(collection: DatapackCollection, refused: ReadonlyMap<string, string>, vanilla: VanillaRecipes | undefined, readsRecipes: boolean): MacroReferences | undefined {
  const { packs, loadSites, functionSites, functionStatus, diagnostics } = collection;
  const lookup = recipeLookup(collection, vanilla), known = readsRecipes ? lookup : () => undefined;
  const reports: DatapackCollection["diagnostics"] = [], dropped = new Set<string>();
  const file = ({ pack, path }: { pack: string; path: string }) => `${pack}\0${path.replace(/:\d+$/, "")}`;
  for (const { caller, named, macro, ...site } of loadSites) {
    // Java reads only the top-most definition of a function.
    if (functionSites.get(caller)?.pack !== site.pack) continue;
    const error = named.filled ? undefined : refusal(named, known, refused);
    if (error === undefined) continue;
    reports.push({ ...site, reason: macro ? "function call refused by Java" : "function not loaded by Java", error });
    if (macro) continue;
    dropped.add(file(site));
    for (const pack of packs) { delete pack.functions[caller]; delete pack.functionLines?.[caller]; }
    functionStatus.delete(caller);
  }
  if (dropped.size) {
    for (const [id, site] of functionSites) if (dropped.has(file(site))) functionSites.delete(id);
    const keep = <T extends { pack: string; path: string }>(sites: T[]) => { sites.splice(0, sites.length, ...sites.filter(site => !dropped.has(file(site)))); };
    for (const sites of [collection.blockTagSites, collection.damageSites, collection.predicateSites, collection.lootSites, collection.functionCalls, collection.recipeLines, diagnostics]) {
      keep(sites as { pack: string; path: string }[]);
    }
    for (const pending of collection.pendingNative) pending.sites.splice(0, pending.sites.length, ...pending.sites.filter(({ path }) => !dropped.has(file({ pack: pending.pack, path }))));
  }
  diagnostics.push(...reports);

  const macros = loadSites.filter(({ macro, caller, pack }) => macro && functionSites.get(caller)?.pack === pack);
  const recipeLines = macros.filter(({ named }) => named.kind === "recipe"), lootTables = macros.some(({ named }) => named.kind === "loot")
    ? [...refused.keys()] : [];
  let recipes: string[] | undefined;
  if (recipeLines.length && readsRecipes && vanilla) {
    const all = [...collection.recipeSources.keys(), ...[...vanilla.recipes.keys()].map(name => `minecraft:${name}`)].filter(id => lookup(id));
    const names = recipeLines.map(({ macro, named }) => { const pattern = named.filled && macroRecipePattern(macro!); return (id: string) => pattern ? pattern.test(id) : id === named.id; });
    recipes = [...new Set(all)].filter(id => names.some(can => can(id))).sort();
  }
  return recipes || lootTables.length ? { ...(recipes && { recipes }), ...(lootTables.length && { lootTables }) } : undefined;
}
