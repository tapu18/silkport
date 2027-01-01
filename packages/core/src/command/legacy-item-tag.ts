import { legacyBannerTag, patternsKey } from "../features/item/banner.ts";
import { legacyEnchantments } from "../features/loot/legacy-tag.ts";
import { fromSkullOwner, playerHead, profileKey } from "../features/item/profile.ts";
import { isPotion, legacyPotionContents, legacyPotionKeys, potionContentsKey } from "../features/item/potion.ts";
import { nbt, type NbtCompound, type NbtTag } from "../nbt/nbt.ts";
import { VANILLA_ITEM_KEYS } from "./legacy-item-keys.ts";

// The `tag` of a stack that a command of Java 1.20.4 and earlier writes, as Java 1.20.5 upgrades it (#1606, #1643). Compared
// with the upgrade itself in packages/bridge/src/versioned-grammar-item-tags.servers.test.ts.

type Component = [key: string, value: NbtTag];
const namespaced = (id: string) => id.includes(":") ? id : "minecraft:" + id;
const strings = (tag: NbtTag | undefined): string[] | undefined =>
  tag?.type === "list" && tag.value.every(entry => entry.type === "string") ? tag.value.map(entry => String(entry.value)) : undefined;
/** Bits of `HideFlags`. The component they hide has `show_in_tooltip` until 1.21.5. */
const hides = {enchantments: 1, unbreakable: 4, can_break: 8, can_place_on: 16, additional: 32, dyed_color: 64};
const hidden = {show_in_tooltip: nbt.byte(0)};

/** `CanDestroy` and `CanPlaceOn`: a block or a block tag with states. Undefined for one that also tests block NBT. */
function blockPredicates(tag: NbtTag): NbtTag[] | undefined {
  const predicates = strings(tag)?.map(text => {
    const [, id, states] = /^(#?[a-z0-9_.:/-]+)(?:\[([^\]]*)\])?$/.exec(text.trim()) ?? [];
    if (!id) return;
    const pairs = (states ?? "").split(",").filter(Boolean).map(pair => pair.split("=").map(part => part.trim()));
    if (pairs.some(pair => pair.length !== 2)) return;
    const blocks = id.startsWith("#") ? "#" + namespaced(id.slice(1)) : namespaced(id);
    return nbt.compound({blocks: nbt.string(blocks), ...(pairs.length && {state: nbt.compound(Object.fromEntries(pairs.map(([key, value]) => [key!, nbt.string(value!)])))})});
  });
  return predicates?.every(predicate => predicate !== undefined) ? predicates : undefined;
}

/**
 * The components of one key of the tag. The upgrade also turns an empty `CanDestroy` into any block and an empty `Enchantments`
 * into a glint, which 1.20.4 did not mean: those give nothing. So does the bit that hides attributes, which only changes the tooltip.
 * Undefined for a key without a conversion. `merged` components go into those that the stack already has, so a value that takes
 * something away needs a component of its own.
 */
function keyComponents(id: string | undefined, tag: NbtCompound, key: string, value: NbtTag, flags: number, merged: boolean): Component[] | undefined {
  const shown = (bit: number) => flags & bit ? hidden : {};
  switch (key) {
    case "HideFlags": return flags & hides.additional ? [["minecraft:hide_additional_tooltip", nbt.compound({})]] : [];
    case "CustomModelData": return value.type === "int" ? [["minecraft:custom_model_data", value]] : undefined;
    case "Damage": return typeof value.value === "number" ? value.value || merged ? [["minecraft:damage", nbt.int(Math.trunc(value.value))]] : [] : undefined;
    case "Unbreakable": return value.value ? [["minecraft:unbreakable", nbt.compound(shown(hides.unbreakable))]] : [];
    case "CanDestroy": case "CanPlaceOn": {
      const name = key === "CanDestroy" ? "can_break" : "can_place_on", predicates = blockPredicates(value);
      return predicates && (predicates.length ? [["minecraft:" + name, nbt.compound({predicates: nbt.list("compound", predicates), ...shown(hides[name])})]] : []);
    }
    case "Enchantments": case "StoredEnchantments": {
      if (value.type !== "list") return;
      if (!value.value.length) return [];
      const name = key === "Enchantments" ? "minecraft:enchantments" : "minecraft:stored_enchantments";
      return legacyEnchantments(value).map(([component, levels]): Component => levels.type === "compound"
        ? [name, nbt.compound({levels, ...shown(key === "Enchantments" ? hides.enchantments : hides.additional)})] : [component, levels]);
    }
    case "SkullOwner": {
      // The skin in `Properties` and an owner with a name only, which Java looks up, have no conversion.
      const owner = id === undefined || id === playerHead ? fromSkullOwner(value) : undefined;
      return owner && [[profileKey, owner]];
    }
    case "display": {
      if (value.type !== "compound") return;
      const parts: Component[] = [];
      for (const [field, child] of value.value) {
        if (field === "Name" && child.type === "string") parts.push(["minecraft:custom_name", child]);
        else if (field === "Lore" && strings(child)) { if ((child.value as NbtTag[]).length || merged) parts.push(["minecraft:lore", child]); }
        else if (field === "color" && typeof child.value === "number") parts.push(["minecraft:dyed_color", nbt.compound({rgb: nbt.int(child.value), ...shown(hides.dyed_color)})]);
        else return;
      }
      return parts;
    }
    case "Potion": case "CustomPotionColor": case "custom_potion_effects": {
      if (id === undefined || !isPotion(id) && id !== "minecraft:tipped_arrow") return;
      // The first key makes the whole component.
      const contents = legacyPotionContents(tag), first = [...tag.value.keys()].find(name => (legacyPotionKeys as readonly string[]).includes(name));
      return contents && (key === first ? [[potionContentsKey, contents]] : []);
    }
    case "pages": case "title": case "author": case "generation": case "resolved": {
      const raw = (text: string) => nbt.compound({raw: nbt.string(text)}), pages = tag.value.get("pages"), lines = strings(pages);
      if (pages && !lines || tag.value.has("filtered_pages") || tag.value.has("filtered_title")) return;
      // The first key of the book makes the whole component.
      const first = [...tag.value.keys()].find(name => ["pages", "title", "author", "generation", "resolved"].includes(name));
      const content = {...(lines?.length && {pages: nbt.list("compound", lines.map(raw))})};
      if (id === "minecraft:writable_book" && key === "pages") return lines?.length ? [["minecraft:writable_book_content", nbt.compound(content)]] : [];
      if (id !== "minecraft:written_book") return;
      const title = tag.value.get("title"), author = tag.value.get("author");
      // Java shows no page of a book without a title and an author.
      if (key !== first || title?.type !== "string" || author?.type !== "string") return [];
      const generation = tag.value.get("generation")?.value;
      return [["minecraft:written_book_content", nbt.compound({...content, title: raw(title.value), author,
        ...(typeof generation === "number" && generation && {generation: nbt.int(generation)}), ...(tag.value.get("resolved")?.value && {resolved: nbt.byte(1)})})]];
    }
  }
}

const isEmpty = (tag: NbtTag) => Array.isArray(tag.value) ? !tag.value.length : !tag.value;
/** Keys whose components do not replace the old ones when they are merged: levels add up, and a book or a potion needs all its parts. */
function mergesDifferently(key: string, value: NbtTag, tag: NbtCompound): boolean {
  switch (key) {
    case "Enchantments": case "StoredEnchantments": case "Potion": case "CustomPotionColor": case "custom_potion_effects": return true;
    case "Unbreakable": case "CanDestroy": case "CanPlaceOn": return isEmpty(value);
    case "pages": case "title": case "author": case "generation": case "resolved": return !["pages", "title", "author"].every(part => tag.value.has(part));
    default: return false;
  }
}

/**
 * The components of a whole `tag`, and the keys that have no conversion. `id` is unknown when a command merges a part of a
 * stack (`merged`).
 */
export function legacyTagComponents(id: string | undefined, tag: NbtCompound, merged = false): {components: Map<string, NbtTag>; rest: NbtCompound} {
  const java = id === undefined ? undefined : namespaced(id), found = java === undefined ? undefined : legacyBannerTag(java, tag);
  // Merging no patterns removes the old ones, which no component does.
  const banner = merged && tag.value.has("BlockEntityTag") && !found?.components.some(([key]) => key === patternsKey) ? undefined : found;
  const source = banner?.rest ?? tag, flags = source.value.get("HideFlags")?.value;
  const components = new Map(banner?.components), data = nbt.compound({}), rest = nbt.compound({});
  for (const [key, value] of source.value) {
    if (!VANILLA_ITEM_KEYS.has(key)) { data.value.set(key, value); continue; }
    const parts = merged && mergesDifferently(key, value, source) ? undefined : keyComponents(java, source, key, value, typeof flags === "number" ? flags : 0, merged);
    if (!parts) rest.value.set(key, value);
    for (const [name, component] of parts ?? []) components.set(name, component);
  }
  if (data.value.size) components.set("minecraft:custom_data", data);
  return {components, rest};
}

/** Why a command cannot write the tag: the keys in it without a conversion. */
export const legacyTagProblem = (rest: NbtCompound): string => `旧アイテム NBT の ${[...rest.value.keys()].map(key => `'${key}'`).join("・")} は、このキーまたは値を専用コンポーネントに変換できない`;
