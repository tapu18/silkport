import type { ItemComponent } from "../../command/arguments.ts";
import { deserializeStorage } from "../../command/ir-codec.ts";
import { nbtList } from "../../command/snbt.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { findEntity, type ExecutionContext } from "../../runtime/context.ts";
import { copyNbt, mergeNbt } from "../../runtime/nbt-mutation.ts";
import type { Predicate } from "../../runtime/predicates.ts";
import { stackSpec, type StackSpec } from "../item/components.ts";
import { styledText } from "../item/name.ts";
import { ownerProfile, playerHead, profileKey } from "../item/profile.ts";
import { commandText } from "../text/nbt-text.ts";
import { drawEnchantments, type LootDice } from "./enchant.ts";
import type { LootEntry, LootFraction, LootFunction, LootNumber, LootPool, LootTable, LootText } from "./table.ts";

interface Drop {id: string; count: number; components: Map<string, ItemComponent>; durabilityEdits?: StackSpec["durabilityEdits"]}
type Choice = Exclude<LootEntry, {children: LootEntry[]}>;

/** Tables that Java evaluates in reasonable time stay far below these; a larger one would hang the BDS script. */
const MAX_ROLLS = 10_000, MAX_DEPTH = 64;
const customData = "minecraft:custom_data", damageKey = "minecraft:damage", bookContent = "minecraft:written_book_content";

class Unsupported extends Error {}

const decoded = new WeakMap<LootFunction, NbtCompound>();
function value(fn: LootFunction, text: string): NbtCompound {
  let tag = decoded.get(fn);
  if (!tag) decoded.set(fn, tag = deserializeStorage(text));
  return tag;
}

const entries = (tag: NbtTag | undefined): NbtTag[] => tag?.type !== "list" ? []
  // A list of mixed types wraps its plain values.
  : tag.value.map(item => item.type === "compound" && item.value.size === 1 && item.value.get("") || item);

/** A component that is a compound, to be changed in place. */
function compoundOf(drop: Drop, key: string): NbtCompound {
  const current = drop.components.get(key)?.value;
  // Java starts a book without content from an empty title and author.
  const tag = current?.type === "compound" ? copyNbt(current) as NbtCompound
    : nbt.compound(key === bookContent ? {title: nbt.string(""), author: nbt.string("")} : {});
  drop.components.set(key, {key, removed: false, value: tag});
  return tag;
}

function editList(fn: Extract<LootFunction, {kind: "list" | "lore"}>, drop: Drop, lines = entries(value(fn, fn.lines).value.get("lines"))): void {
  const key = fn.kind === "lore" ? "minecraft:lore" : fn.component, field = fn.kind === "list" ? fn.field : undefined;
  const current = drop.components.get(key)?.value;
  const old = entries(field === undefined ? current : current?.type === "compound" ? current.value.get(field) : undefined);
  const at = fn.offset ?? 0;
  if ((fn.mode === "insert" || fn.mode === "replace_section") && (at < 0 || at > old.length)) return;
  const result = nbtList(fn.mode === "append" ? [...old, ...lines] : fn.mode === "replace_all" ? lines
    : [...old.slice(0, at), ...lines, ...old.slice(fn.mode === "insert" ? at : at + (fn.size ?? lines.length))]);
  if (field !== undefined) compoundOf(drop, key).value.set(field, result);
  else drop.components.set(key, {key, removed: false, value: result});
}

/** The levels of the item's enchantments, to be changed in place. */
function enchantLevels(drop: Drop): NbtCompound {
  const tag = compoundOf(drop, drop.id === "minecraft:enchanted_book" ? "minecraft:stored_enchantments" : "minecraft:enchantments");
  // Java before 1.21.5 nests the levels.
  const nested = tag.value.get("levels");
  return nested?.type === "compound" ? nested : tag;
}

function enchantByChance(fn: Extract<LootFunction, {kind: "enchantRandomly" | "enchantWithLevels"}>, drop: Drop, dice: LootDice, number: (n: LootNumber) => number): void {
  const drawn = drawEnchantments(fn, drop.id, dice, number);
  if (!drawn) return;
  if (drop.id === "minecraft:book") {
    // Java makes a new stack of one enchanted book.
    drop.id = "minecraft:enchanted_book";
    drop.count = 1;
    drop.components.clear();
  }
  const levels = enchantLevels(drop);
  for (const [name, level] of drawn) {
    const id = "minecraft:" + name, old = levels.value.get(id)?.value;
    levels.value.set(id, nbt.int(Math.max(level, typeof old === "number" ? old : 0)));
  }
}

function enchant(fn: Extract<LootFunction, {kind: "enchant"}>, drop: Drop, number: (n: LootNumber) => number): void {
  if (drop.id === "minecraft:book") drop.id = "minecraft:enchanted_book";
  const levels = enchantLevels(drop);
  for (const [id, amount] of Object.entries(fn.levels)) {
    const old = fn.add ? levels.value.get(id)?.value : 0;
    const level = Math.max(0, Math.min(255, number(amount) + (typeof old === "number" ? old : 0)));
    if (level) levels.value.set(id, nbt.int(level));
    else levels.value.delete(id);
  }
}

/**
 * The stacks of `loot … loot <table>`, or of a table that has no ID, in Java's order. Undefined stands for an empty stack, which `spawn` and `replace`
 * count. A string is the reason the table cannot be evaluated. Stacks above the maximum size are left to the host.
 * Java's luck is always 0 for this source, so `bonus_rolls` and `quality` have no effect. Measured on Java 26.3 (#894).
 */
export function rollLoot(state: RuntimeState, source: string | LootTable, context: ExecutionContext): (StackSpec | undefined)[] | string {
  const random = () => state.host?.random?.() ?? Math.random();
  const id = typeof source === "string" ? source : "(inline)";
  const dice: LootDice = {int: bound => Math.floor(random() * bound), float: random};
  let rolls = 0;
  const number = (n: LootNumber): number => {
    if (typeof n === "number") return n;
    if ("min" in n) return n.max <= n.min ? n.min : n.min + Math.floor(random() * (n.max - n.min + 1));
    let hits = 0;
    for (let i = 0; i < Math.min(n.n, MAX_ROLLS); i++) if (random() < n.p) hits++;
    return hits;
  };
  const fraction = (n: LootFraction): number => typeof n === "number" ? n : n.to <= n.from ? n.from : n.from + random() * (n.to - n.from);
  const passes = (when: Predicate | undefined): boolean => {
    if (!when) return true;
    const result = state.predicates.evaluateValue(when, context, state.host);
    if (typeof result === "string") throw new Unsupported(`ルートテーブルの条件を評価できない: ${result}`);
    return result;
  };
  /**
   * What the texts show for the executor at its own position. Undefined where Java leaves them unresolved, without an
   * executor or for a score of several entities, and where Bedrock has no such text, such as the name of a mob's type.
   */
  const resolved = (texts: LootText, tags: readonly NbtTag[]): NbtTag[] | undefined => {
    const entity = context.executor === undefined ? undefined : findEntity(state.host, context.executor);
    if (!entity) return;
    const {position, rotation, dimension} = entity, shown: NbtTag[] = [];
    for (const tag of tags) {
      const result = commandText(state, {kind: "text", ...texts, value: tag}, {...context, position, rotation, dimension, anchor: "feet"});
      if ("error" in result) {
        if (result.kept) return;
        throw new Unsupported(`ルートテーブルの名前・説明文を読めない: ${result.error}`);
      }
      if (!styledText(result.text, false)) return;
      shown.push(result.text);
    }
    return shown;
  };
  const apply = (functions: LootFunction[] | undefined, drops: Drop[]): Drop[] => {
    for (const drop of drops) for (const fn of functions ?? []) {
      if (!passes(fn.when)) continue;
      switch (fn.kind) {
        case "count": drop.count = Math.max(0, number(fn.count) + (fn.add ? drop.count : 0)); break;
        case "set": {
          let {value: components} = value(fn, fn.components);
          if (fn.texts) {
            const shown = resolved(fn.texts, [...components.values()]);
            if (!shown) break;
            components = new Map([...components.keys()].map((key, index) => [key, shown[index]!]));
          }
          for (const key of fn.remove ?? []) {
            drop.components.delete(key);
            if (key === damageKey) delete drop.durabilityEdits;
          }
          for (const [key, tag] of components) {
            if (key === damageKey) delete drop.durabilityEdits;
            drop.components.set(key, {key, removed: false, value: tag, ...(fn.blocks?.[key] && {bedrockBlocks: fn.blocks[key]})});
          }
          break;
        }
        case "data": mergeNbt(compoundOf(drop, fn.component ?? customData), value(fn, fn.tag)); break;
        case "list": case "lore": {
          const shown = fn.kind === "list" && fn.texts ? resolved(fn.texts, entries(value(fn, fn.lines).value.get("lines"))) : [];
          if (shown) editList(fn, drop, fn.kind === "list" && fn.texts ? shown : undefined);
          break;
        }
        case "owner": {
          const player = drop.id !== playerHead || context.executor === undefined ? undefined : findEntity(state.host, context.executor);
          if (player?.type !== "minecraft:player") break;
          const uuid = state.host?.entityUuid?.(player.id);
          if (player.name === undefined || !uuid) throw new Unsupported("頭の持ち主にするプレイヤーの名前か UUID を読めない");
          drop.components.set(profileKey, {key: profileKey, removed: false, value: ownerProfile(player.name, uuid)});
          break;
        }
        case "enchant": enchant(fn, drop, number); break;
        case "enchantRandomly": case "enchantWithLevels": enchantByChance(fn, drop, dice, number); break;
        case "durability":
          if (!fn.add) {
            drop.components.delete(damageKey);
            drop.durabilityEdits = [];
          }
          (drop.durabilityEdits ??= []).push({left: fraction(fn.left), ...(fn.add && {add: true})});
      }
    }
    return drops;
  };
  /** Whether Java's `expand` succeeds, which decides what alternatives and sequences do next. */
  const expand = (entry: LootEntry, choices: Choice[]): boolean => {
    if (!passes(entry.when)) return false;
    switch (entry.kind) {
      case "alternatives": return entry.children.some(child => expand(child, choices));
      case "sequence": return entry.children.every(child => expand(child, choices));
      case "group": {
        const results = entry.children.map(child => expand(child, choices));
        return results.length === 1 ? results[0]! : true;
      }
    }
    choices.push(entry);
    return true;
  };
  const choose = (choices: Choice[]): Choice | undefined => {
    const weight = (choice: Choice) => Math.max(0, choice.weight ?? 1);
    let left = choices.reduce((sum, choice) => sum + weight(choice), 0);
    if (!left) return;
    if (choices.length === 1) return choices[0];
    left = Math.floor(random() * left);
    return choices.find(choice => (left -= weight(choice)) < 0);
  };
  const pool = (source: LootPool, depth: number): Drop[] => {
    if (!passes(source.when)) return [];
    const drops: Drop[] = [];
    for (let left = number(source.rolls); left > 0; left--) {
      if (++rolls > MAX_ROLLS) throw new Unsupported(`ルートテーブル ${id} の抽選が ${MAX_ROLLS} 回を超えた`);
      const choices: Choice[] = [];
      for (const entry of source.entries) expand(entry, choices);
      const choice = choose(choices);
      if (!choice || choice.kind === "empty") continue;
      if (choice.kind === "unsupported") throw new Unsupported(choice.reason);
      const made = choice.kind === "item" ? [{id: choice.id, count: 1, components: new Map<string, ItemComponent>()}] : table(choice.table, depth + 1);
      for (const drop of apply(choice.functions, made)) drops.push(drop);
    }
    return apply(source.functions, drops);
  };
  const table = (source: string | LootTable, depth: number): Drop[] => {
    if (depth > MAX_DEPTH) throw new Unsupported(`ルートテーブル ${id} の入れ子が深すぎる`);
    const found = typeof source === "string" ? state.lootTables.get(source) : source;
    if (!found) throw new Unsupported(missingLootTable(String(source)));
    return apply(found.functions, found.pools.flatMap(part => pool(part, depth)));
  };
  try {
    return table(source, 0).map(drop => {
      if (!drop.count || drop.id === "minecraft:air") return undefined;
      const spec = stackSpec({kind: "item", id: drop.id, tag: false, components: [...drop.components.values()]}, drop.count, false);
      if (typeof spec === "string") throw new Unsupported(spec);
      return drop.durabilityEdits ? {...spec.stack, durabilityEdits: drop.durabilityEdits} : spec.stack;
    });
  } catch (error) {
    if (error instanceof Unsupported) return error.message;
    throw error;
  }
}

export const missingLootTable = (id: string): string => id.startsWith("minecraft:")
  ? `バニラのルートテーブル ${id} は変換後のワールドにない` : `ルートテーブル ${id} がデータパックにない`;
