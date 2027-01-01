import type { StackCopy } from "../../command/arguments.ts";
import { legacyTagComponents } from "../../command/legacy-item-tag.ts";
import { legacyDisplayModelData } from "../../command/normalize-1-21-4.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { copyNbt } from "../../runtime/nbt-mutation.ts";
import { componentJson, unwrapElement } from "../text/component.ts";
import { profileKey, toSkullOwner } from "./profile.ts";
import { settleLegacyCount } from "./legacy-count.ts";

// Stacks that commands of Java 1.20.4 and earlier copy between a container or an entity and other NBT (#1762). The runtime
// holds stacks with `count` and `components`. Storage and the `data` of markers keep what the author's paths and filters
// name, `Count` and `tag`, so a stack changes its form when it is copied. A `tag` that the author made is never touched.

export const bundleContents = "minecraft:bundle_contents";
export const isBundle = (id: string): boolean => /(?:^|[:_])bundle$/.test(id);

const compound = (entries: Iterable<[string, NbtTag]>): NbtCompound => ({type: "compound", value: new Map(entries)});
const single = new Set(["Item", "SelectedItem", "item"]), lists = new Set(["Items", "Inventory", "EnderItems", "HandItems", "ArmorItems"]);
/** Lists whose elements are slots, where an empty stack holds its place. */
const slotLists = new Set(["HandItems", "ArmorItems"]);

function legacyLevels(tag: NbtTag): NbtTag | undefined {
  const levels = tag.type === "compound" ? tag.value.get("levels") ?? tag : undefined;
  return levels?.type === "compound" ? nbt.list("compound", [...levels.value].map(([id, level]) =>
    nbt.compound({id: nbt.string(id), lvl: nbt.short(Number(level.value))}))) : undefined;
}

/** The model number, which the runtime holds as the int of 1.20.5 or as the only float of 1.21.4. */
function modelNumber(tag: NbtTag): NbtTag | undefined {
  if (tag.type === "int") return tag;
  const floats = tag.type === "compound" && tag.value.size === 1 ? tag.value.get("floats") : undefined;
  const [first, ...rest] = floats?.type === "list" ? floats.value : [];
  return first?.type === "float" && !rest.length && Number.isInteger(first.value) ? nbt.int(first.value) : undefined;
}

/** JSON text, which commands of these versions write as it is, and as which 26.3 text of a saved stack goes back (#824). */
function legacyText(tag: NbtTag): NbtTag {
  if (tag.type === "string") try { JSON.parse(tag.value); return tag; } catch { /* the text itself */ }
  return nbt.string(JSON.stringify(componentJson(tag)));
}

function toLegacyStack(stack: NbtTag): NbtTag {
  if (stack.type !== "compound" || !stack.value.has("id")) return stack;
  const value = new Map(stack.value), count = value.get("count"), components = value.get("components");
  value.delete("count");
  value.delete("components");
  if (count) value.set("Count", count.type === "int" ? nbt.byte((count.value << 24) >> 24) : count);
  if (components?.type !== "compound") return compound(value);
  const tag = new Map<string, NbtTag>(), display = new Map<string, NbtTag>(), rest = new Map<string, NbtTag>();
  for (const [name, component] of components.value) {
    const model = name === "minecraft:custom_model_data" ? modelNumber(component) : undefined;
    const levels = name === "minecraft:enchantments" || name === "minecraft:stored_enchantments" ? legacyLevels(component) : undefined;
    const owner = name === profileKey ? toSkullOwner(component) : undefined;
    if (name === "minecraft:custom_data" && component.type === "compound") for (const [key, data] of component.value) tag.set(key, data);
    else if (name === "minecraft:damage") tag.set("Damage", component);
    else if (owner) tag.set("SkullOwner", owner);
    else if (model) tag.set("CustomModelData", model);
    else if (name === bundleContents && component.type === "list") {
      // Java 1.20.4 removes the key with the last stack.
      if (component.value.length) tag.set("Items", nbt.list("compound", component.value.map(toLegacyStack)));
    } else if (levels) tag.set(name === "minecraft:enchantments" ? "Enchantments" : "StoredEnchantments", levels);
    else if (name === "minecraft:unbreakable") tag.set("Unbreakable", nbt.byte(1));
    else if (name === "minecraft:custom_name") display.set("Name", legacyText(component));
    else if (name === "minecraft:lore") display.set("Lore", component.type === "list" ? nbt.list("string", component.value.map(line => legacyText(unwrapElement(line)))) : component);
    else rest.set(name, component);
  }
  if (display.size) tag.set("display", compound(display));
  if (tag.size) value.set("tag", compound(tag));
  // What has no old form stays, so that a copy back loses nothing.
  if (rest.size) value.set("components", compound(rest));
  return compound(value);
}

/** A whole stack as Java 1.20.4 loads it, where one without items is empty, or with `merged` the parts of one. */
function toModernStack(stack: NbtTag, merged = false): NbtTag {
  if (stack.type !== "compound") return stack;
  const value = new Map(stack.value), count = value.get("Count"), id = value.get("id"), tag = value.get("tag");
  const name = id?.type === "string" ? id.value : undefined;
  value.delete("Count");
  value.delete("tag");
  if (count) value.set("count", count);
  // Worlds that ran before #1762 can have stored stacks with `count`, which this keeps.
  if (!merged && (!name || !settleLegacyCount(compound(value))) ) return compound([]);
  if (value.has("count")) {
    const settled = compound([["count", value.get("count")!]]);
    settleLegacyCount(settled);
    value.set("count", settled.value.get("count")!);
  }
  if (tag?.type !== "compound") return compound(value);
  const own = new Map(tag.value), contents = name === undefined && merged || name !== undefined && isBundle(name) ? own.get("Items") : undefined;
  const held = value.get("components"), components = new Map(held?.type === "compound" ? held.value : []);
  if (contents?.type === "list") {
    own.delete("Items");
    components.set(bundleContents, nbt.list("compound", contents.value.map(entry => toModernStack(entry)).filter(isStack)));
  }
  const converted = legacyTagComponents(name, compound(own), merged);
  for (const [key, component] of converted.components) components.set(key, component);
  // The host refuses these names, as the conversion refuses a literal with such a key.
  for (const [key, data] of converted.rest.value) components.set(`tag.${key}`, data);
  if (components.size) value.set("components", compound(components));
  return compound(value);
}

const isStack = (tag: NbtTag): boolean => tag.type !== "compound" || tag.value.size > 0;

function convert(tag: NbtTag, {to, at}: StackCopy, merged: boolean, slots = false): NbtTag {
  if (tag.type === "list") {
    const stacks = tag.value.map(entry => convert(entry, {to, at: "stack"}, false));
    return {...tag, value: to === "legacy" || slots ? stacks : stacks.filter(isStack)};
  }
  if (at === "stack") return to === "legacy" ? toLegacyStack(tag) : toModernStack(tag, merged);
  if (tag.type !== "compound") return tag;
  if (at === "display") {
    const item = to === "legacy" ? toLegacyStack(tag) : toModernStack(tag, merged);
    return to === "legacy" ? item : legacyDisplayModelData(compound([["item", item]])).value.get("item")!;
  }
  return compound([...tag.value].map(([key, child]): [string, NbtTag] => [key, single.has(key) ? convert(child, {to, at: key === "item" ? "display" : "stack"}, merged)
    : lists.has(key) ? convert(child, {to, at: "stack"}, merged, slotLists.has(key)) : child]));
}

/** A copied value in the form of the place that it goes to. The value itself does not change. */
export const copyStacks = (tag: NbtTag, copy: StackCopy, merged = false): NbtTag => convert(copyNbt(tag), copy, merged);
