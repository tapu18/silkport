// Java が、行の指すもの（ルートテーブル・predicate・レシピなど）のために読み込まない関数を外す（#2191、#2249）。
// 根拠は docs/findings/05-コマンドの意味の違い/2191-unloaded-functions.md。
import { commandNeeds, macroRecipePattern, needsKey, readLootNeeds, type CommandIR, type LoadReference, type LootNeeds, type MacroReferences, type ReferenceKind } from "@je2be/core";
import { recipeGroup } from "./blocked-recipes.ts";
import type { DatapackCollection } from "./datapack-collection.ts";
import type { PackEntries } from "./datapack-metadata.ts";
import { vanillaFiles } from "./vanilla-files.ts";
import type { VanillaRecipes } from "./vanilla-recipes.ts";

/** A function line that names something Java looks up when it loads the function. */
export type LoadSite = { pack: string; path: string; command: string; /** The function the line is in. */ caller: string; named: LoadReference; /** The Java version that reads the line. */ version: string; /** Set for a macro line, which Java reads when the function is called. */ macro?: NonNullable<CommandIR["macro"]> };

const kindNames: Record<ReferenceKind, string> = {
  recipe: "レシピ", advancement: "進捗", loot_table: "ルートテーブル", item_modifier: "アイテム修飾子", predicate: "predicate", "tags/mob_effect": "効果のタグ",
};
const definitionPath = /^data\/([a-z0-9_.-]+)\/(?:(loot_table|item_modifier|predicate|advancement)(s?)|(tags\/mob_effect))\/([a-z0-9_./-]*)\.json$/;

/**
 * Note what a pack defines of what lines can name, as `<kind> <id>`. Without the directory that its version reads, either one counts.
 * Java skips a file that is no JSON.
 */
export function noteDefinitions(entries: PackEntries, functionDirectory: "function" | "functions" | undefined, definitions: Set<string>): void {
  for (const [key, bytes] of entries) {
    const [, namespace, kind, plural, tags, path] = definitionPath.exec(key) ?? [];
    if (namespace === undefined || kind && functionDirectory && (functionDirectory === "functions") !== (plural === "s")) continue;
    try { JSON.parse(bytes.toString("utf8")); } catch { continue; }
    definitions.add(`${kind ?? tags} ${namespace}:${path}`);
  }
}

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

/** Why `loot` and `item modify` cannot use this. */
const needsRefusal = (name: string, needs: readonly string[]): string => `${name} が、コマンドにない情報を使う: ${needs.join("、")}`;

/** The loot tables that no line of this world can use with `loot`, with the reason. */
export function refusedLootTables(files: LootNeeds): Map<string, string> {
  const prefix = needsKey("loot_table", "");
  return new Map([...files.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)).sort().flatMap(id => {
    const needs = commandNeeds(files.get(needsKey("loot_table", id)), files);
    return needs.length ? [[id, needsRefusal(`ルートテーブル ${id}`, needs)] as const] : [];
  }));
}

/** Tells why Java does not read a line that names this. Nothing counts as missing while a pack is not known. */
function refusals({ definitions, lootNeeds, unknownPacks }: DatapackCollection, recipeExists: (id: string) => boolean | undefined): (site: LoadSite) => string | undefined {
  const missing = (kind: ReferenceKind, id: string, version: string): boolean => {
    if (unknownPacks.size) return false;
    if (kind === "recipe") return recipeExists(id) === false;
    if (definitions.has(`${kind} ${id}`)) return false;
    return !id.startsWith("minecraft:") || vanillaFiles(version)?.has(`${kind}/${id.slice("minecraft:".length)}`) === false;
  };
  return ({ named, version }) => {
    const { kind } = named, lost = (kind: ReferenceKind, id: string) => missing(kind, id, version) ? `${kindNames[kind]} ${id} がない` : undefined;
    // The game's own tables count as the packs' do.
    const files = { get: (key: string) => lootNeeds.get(key) ?? vanillaNeeds(key, version) };
    if ("inline" in named) {
      for (const { kind, id } of named.inline.names) { const reason = lost(kind, id); if (reason) return reason; }
    } else {
      if (named.filled) return;
      const reason = lost(kind, named.id);
      if (reason) return reason;
    }
    if (!named.limited) return;
    const needs = commandNeeds("inline" in named ? named.inline : files.get(needsKey(kind as "loot_table" | "item_modifier", named.id)), files);
    return needs.length ? needsRefusal("inline" in named ? `行に直接書いた${kindNames[kind]}` : `${kindNames[kind]} ${named.id}`, needs) : undefined;
  };
}

function vanillaNeeds(key: string, version: string): ReturnType<LootNeeds["get"]> {
  const [, kind, path] = /^(loot_table|item_modifier) minecraft:(.*)$/.exec(key) ?? [];
  const raw = kind && vanillaFiles(version)?.read(`${kind}/${path}`);
  return raw ? readLootNeeds(raw, kind as "loot_table" | "item_modifier") : undefined;
}

/**
 * Take the functions away that Java does not load, with all that was collected from their lines, and report each. Returns what
 * the runtime has to know to fail the calls whose macro lines come to name such a thing.
 */
export function dropUnloadedFunctions(collection: DatapackCollection, vanilla: VanillaRecipes | undefined, readsRecipes: boolean): MacroReferences | undefined {
  const { packs, loadSites, functionSites, functionStatus, diagnostics } = collection;
  const recipeExists = recipeLookup(collection, vanilla), refusal = refusals(collection, readsRecipes ? recipeExists : () => undefined);
  const reports: DatapackCollection["diagnostics"] = [], dropped = new Set<string>(), reported = new Set<string>(), functions: Record<string, string> = {};
  const file = ({ pack, path }: { pack: string; path: string }) => `${pack}\0${path.replace(/:\d+$/, "")}`;
  for (const site of loadSites) {
    const { caller, macro, pack, path, command } = site, line = `${pack}\0${path}`;
    // Java reads only the top-most definition of a function.
    if (functionSites.get(caller)?.pack !== pack || reported.has(line)) continue;
    const error = refusal(site);
    if (error === undefined) continue;
    reported.add(line);
    reports.push({ pack, path, command, reason: macro ? "function call refused by Java" : "function not loaded by Java", error });
    if (macro) { functions[caller] ??= error; continue; }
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

  for (const id of Object.keys(functions)) if (!functionSites.has(id)) delete functions[id];
  const recipeLines = loadSites.filter(({ macro, caller, pack, named }) => macro && named.kind === "recipe" && "filled" in named && functionSites.get(caller)?.pack === pack);
  let recipes: string[] | undefined;
  if (recipeLines.length && readsRecipes && vanilla) {
    const all = [...collection.recipeSources.keys(), ...[...vanilla.recipes.keys()].map(name => `minecraft:${name}`)].filter(recipeExists);
    const patterns = recipeLines.map(({ macro }) => macroRecipePattern(macro!));
    recipes = [...new Set(all)].filter(id => patterns.some(pattern => pattern?.test(id))).sort();
  }
  const refused = Object.keys(functions).length > 0;
  return recipes || refused ? { ...(recipes && { recipes }), ...(refused && { functions }) } : undefined;
}
