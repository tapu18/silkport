// pack.mcmeta の filter.block が何を遮断するかを、対象ごとに分ける（#1719）。
import { recipeGroup, recipeGroupNames, type RecipeGroup } from "./blocked-recipes.ts";
import type { DatapackCollection } from "./datapack-collection.ts";
import type { VanillaData } from "./vanilla-recipes.ts";

/** DataVersion of Java 1.21, the first release with `recipe` and `tags/item` in place of `recipes` and `tags/items`. */
const SINGULAR_DIRECTORIES = 3953;
/** DataVersion of Java 26.3, the first release whose brewing recipes are data. No filter reaches them before. */
const BREWING_RECIPES = 5023;
const renamed = /^(tags\/)?(advancement|recipe|loot_table|predicate|item_modifier|structure|function|item|block|entity_type|fluid|game_event)\//;

const directoryNames: Record<string, string> = {
  advancement: "進捗", recipe: "レシピ", loot_table: "ルートテーブル", tags: "タグ", function: "関数", predicate: "predicate", item_modifier: "アイテム修飾子",
  structure: "構造物", worldgen: "地形生成", damage_type: "ダメージ種別", enchantment: "エンチャント",
};
const directoryOf = (path: string) => { const name = path.split("/")[0]!; return Object.hasOwn(directoryNames, name) ? name : name.replace(/s$/, ""); };
const labels = (paths: Iterable<string>) => [...new Set([...paths].map(path => { const directory = directoryOf(path); return directoryNames[directory] ?? directory; }))].sort();

type Rule = { namespace?: RegExp; path?: RegExp };

/** Undefined for a rule that cannot be read. A missing pattern matches everything. */
function readRule(raw: unknown): Rule | undefined {
  if (!raw || typeof raw !== "object") return;
  const rule: Rule = {};
  for (const key of ["namespace", "path"] as const) {
    if (!(key in raw)) continue;
    const pattern = (raw as Record<string, unknown>)[key];
    if (typeof pattern !== "string") return;
    try { rule[key] = new RegExp(pattern); } catch { return; }
  }
  return rule;
}

/** Java removes a lower pack's resource when both patterns of a filter rule find a match. */
const blocks = (rules: Rule[], namespace: string, path: string): boolean =>
  rules.some(rule => (rule.namespace?.test(namespace) ?? true) && (rule.path?.test(path) ?? true));

/** Without the game's files, only a pattern that begins with the directory is known to stop at the advancements. */
const onlyAdvancements = ({ path }: Rule): boolean => !!path && /^\^?advancements?(?![a-z_])[^|]*$/.test(path.source);

/** The vanilla files by the paths the world's version gives them. */
function vanillaFiles({ files, recipes }: VanillaData, dataVersion = Infinity): { path: string; group?: RecipeGroup }[] {
  return files.flatMap(file => {
    const path = dataVersion < SINGULAR_DIRECTORIES ? file.replace(renamed, (_, tags = "", name) => `${tags}${name}s/`) : file;
    const name = /^recipe\/(.+)\.json$/.exec(file)?.[1];
    const group = name === undefined ? undefined : recipeGroup(String((recipes.get(name) as { type?: unknown } | undefined)?.type));
    return group === "brewing" && dataVersion < BREWING_RECIPES ? [] : [{ path, ...(group && { group }) }];
  });
}

/**
 * Apply a pack's filter to the packs below it, and report it by what it blocks. The recipes of lower packs go. Vanilla recipes
 * go by whole groups, which the output pack replaces (`blockedRecipes`). Everything else stays.
 */
export function applyPackFilter(name: string, metadata: unknown, dataVersion: number | undefined, loadVanilla: () => VanillaData | undefined,
  { diagnostics, recipeSources, lowerFiles, blockedRecipes }: Pick<DatapackCollection, "diagnostics" | "recipeSources" | "lowerFiles" | "blockedRecipes">): void {
  if (!metadata || typeof metadata !== "object" || !("filter" in metadata)) return;
  const filter = metadata.filter as { block?: unknown } | null;
  if (!Array.isArray(filter?.block) || !filter.block.length) return;
  const read = filter.block.map(readRule), rules = read.filter(rule => rule !== undefined);
  const source = `遮断ルール ${JSON.stringify(filter.block)}`;
  const report = (reason: string, targets: string) => diagnostics.push({ pack: name, path: "pack.mcmeta", reason, error: `${targets}: ${source}` });

  for (const [id, { file }] of recipeSources) if (blocks(rules, id.split(":")[0]!, file)) recipeSources.delete(id);

  const kept: string[] = rules.length < read.length ? ["読み取れない規則"] : [];
  const lower = labels(lowerFiles.filter(({ namespace, path }) => directoryOf(path) !== "recipe" && blocks(rules, namespace, path)).map(({ path }) => path));
  kept.push(...lower.map(label => `下位のデータパックの${label}`));

  const reached = rules.filter(rule => rule.namespace?.test("minecraft") ?? true);
  let advancements = false;
  const vanilla = loadVanilla();
  if (vanilla) {
    const hit: string[] = [], recipes = new Map<RecipeGroup, { all: number; blocked: number }>();
    for (const { path, group } of vanillaFiles(vanilla, dataVersion)) {
      const blocked = blocks(reached, "minecraft", path);
      if (group) {
        const count = recipes.get(group) ?? { all: 0, blocked: 0 };
        recipes.set(group, { all: count.all + 1, blocked: count.blocked + (blocked ? 1 : 0) });
      } else if (blocked) hit.push(path);
    }
    advancements = hit.some(path => directoryOf(path) === "advancement");
    kept.push(...labels(hit.filter(path => directoryOf(path) !== "advancement")).map(label => `バニラの${label}`));
    const whole = [...recipes].filter(([, { all, blocked }]) => blocked === all).map(([group]) => group);
    const partial = [...recipes].filter(([, { all, blocked }]) => blocked > 0 && blocked < all);
    for (const group of whole) blockedRecipes.add(group);
    if (whole.length) report("pack filter vanilla recipes", whole.map(group => recipeGroupNames[group]).join("、"));
    if (partial.length) report("pack filter vanilla recipes partial", partial.map(([group, { all, blocked }]) => `${recipeGroupNames[group]} ${all} 件のうち ${blocked} 件`).join("、"));
  } else {
    advancements = reached.some(onlyAdvancements);
    if (!reached.every(onlyAdvancements)) kept.push("server.jar がなく、バニラの何を遮断するかを確認していない");
  }
  if (advancements) report("pack filter vanilla advancements", "バニラの進捗");
  if (kept.length) report("pack filter unsupported", kept.join("、"));
}
