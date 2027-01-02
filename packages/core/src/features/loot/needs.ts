// What a loot table needs besides the position and `@s`. Java 26.4 reads no `loot … loot` line whose table needs more (#2191,
// packages/bridge/src/unloaded-functions.servers.test.ts). Conditions never count: they are false without what they test.

export type LootFileKind = "loot_table" | "item_modifier" | "predicate";
/** A file that a table, an item modifier or a condition names. */
type Named = {kind: LootFileKind; id: string};
/** What one file needs itself, and what it names. */
export interface FileNeeds {needs: string[]; names: Named[]}
/** By `needsKey`. */
export type LootNeeds = Map<string, FileNeeds>;
export const needsKey = (kind: LootFileKind, id: string): string => `${kind} ${id}`;

/** What the values of `source`, `entity` and `target` stand for. `this` is there. */
const sources: Record<string, string> = {
  attacker: "攻撃者", direct_attacker: "直接の攻撃者", attacking_player: "攻撃したプレイヤー", target_entity: "対象のエンティティ",
  interacting_entity: "操作したエンティティ", block_entity: "ブロックエンティティ", tool: "道具",
};
const fixed: Record<string, string> = {"minecraft:apply_bonus": "道具", "minecraft:enchanted_count_increase": "攻撃者", "minecraft:copy_state": "ブロックの状態"};
/** The fields that name one of `sources`, by the type of the modifier or number. */
const named: Record<string, string> = {
  "minecraft:set_name": "entity", "minecraft:set_lore": "entity", "minecraft:fill_player_head": "entity",
  "minecraft:copy_name": "source", "minecraft:copy_components": "source", "minecraft:copy_custom_data": "source", "minecraft:score": "target",
};
/** Fields with data that is no part of the table. */
const skipped = new Set(["components", "tag", "name", "lore", "pages", "ops"]);

const qualified = (id: string) => id.includes(":") ? id : `minecraft:${id}`;
const list = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? value : [value];

/** Conversion only: read a loot table, an item modifier or a condition in the form of Java 26.3 and later, from a file or a command. */
export function readLootNeeds(raw: unknown, kind: LootFileKind): FileNeeds {
  const needs = new Set<string>(), names = new Map<string, Named>();
  const name = (kind: LootFileKind, id: string) => names.set(needsKey(kind, qualified(id)), {kind, id: qualified(id)});
  // Conditions need nothing, but what they name has to exist.
  const condition = (value: unknown): void => {
    if (typeof value === "string") name("predicate", value);
    else if (Array.isArray(value)) value.forEach(condition);
    else if (value && typeof value === "object") for (const key of ["term", "terms"]) condition((value as Record<string, unknown>)[key]);
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    const o = value as Record<string, unknown>, type = typeof o.type === "string" ? qualified(o.type) : "";
    if (Object.hasOwn(fixed, type)) needs.add(fixed[type]!);
    if (Object.hasOwn(named, type)) {
      const field = o[named[type]!], source = field && typeof field === "object" ? (field as Record<string, unknown>).target ?? (field as Record<string, unknown>).source : field;
      if (typeof source === "string" && Object.hasOwn(sources, source)) needs.add(sources[source]!);
    }
    for (const [key, child] of Object.entries(o)) {
      if (skipped.has(key)) continue;
      if (key === "condition") { condition(child); continue; }
      if (key === "modifier" || key === "functions") for (const one of list(child)) if (typeof one === "string") name("item_modifier", one);
      if (key === "value" && type === "minecraft:loot_table") for (const one of list(child)) if (typeof one === "string") name("loot_table", one);
      walk(child);
    }
  };
  // The file of an item modifier can be a list, or only the name of another one.
  if (kind === "predicate") condition(raw);
  else if (kind === "item_modifier") walk({modifier: raw});
  else walk(raw);
  return {needs: [...needs], names: [...names.values()]};
}

/** What a loot table or an item modifier, with all that it names, needs that the command lacks. Files that are not in `files` are not judged. */
export function commandNeeds(from: FileNeeds | undefined, files: Pick<LootNeeds, "get">): string[] {
  const needs = new Set<string>(), seen = new Set<FileNeeds>();
  const visit = (file: FileNeeds | undefined) => {
    if (!file || seen.has(file)) return;
    seen.add(file);
    for (const need of file.needs) needs.add(need);
    for (const {kind, id} of file.names) visit(files.get(needsKey(kind, id)));
  };
  visit(from);
  return [...needs];
}
