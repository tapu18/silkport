import { legacyTagComponents } from "../../command/legacy-item-tag.ts";
import { currentId } from "../../command/renamed-ids.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { componentChildren, decodeComponent, normalizeComponent, parseComponent, unwrapElement } from "../text/component.ts";
import { settleLegacyCount } from "./legacy-count.ts";
import { bundleContents, isBundle } from "./legacy-stack.ts";
import { isPotion } from "./potion.ts";

// A stack that a world of Java 1.20.4 and earlier saved, as Java 26.3 reads it after its upgrade (#824). The `tag` gets the
// components of 1.20.5 by the rules that commands use, and those the form of 26.3. Compared with both versions in
// packages/bridge/src/saved-display-items.servers.test.ts.

const sourceVersion = "1.20.4";
const key = (name: string) => "minecraft:" + name;
const namespaced = (id: string) => id.includes(":") ? id : key(id);
const field = (tag: NbtTag | undefined, name: string) => tag?.type === "compound" ? tag.value.get(name) : undefined;
const numeric = (tag: NbtTag | undefined) => typeof tag?.value === "number" ? tag.value : undefined;
/** Names that only items have, unlike those of `currentId`. */
const renamedItems = new Map([[key("scute"), key("turtle_scute")]]);
const itemId = (id: string) => { const name = currentId(namespaced(id), sourceVersion); return renamedItems.get(name) ?? name; };

const bookKeys = new Set(["pages", "title", "author", "generation", "resolved", "filtered_pages", "filtered_title"]);
const potionKeys = new Set(["Potion", "CustomPotionColor", "custom_potion_effects"]);
const owners: Readonly<Record<string, RegExp>> = {
  SkullOwner: /^minecraft:player_head$/, Charged: /^minecraft:crossbow$/, LodestoneTracked: /^minecraft:compass$/,
  effects: /^minecraft:suspicious_stew$/, instrument: /^minecraft:goat_horn$/, Recipes: /^minecraft:knowledge_book$/,
};
/** Whether the upgrade leaves a key to the map, because it only means something on other items. */
const foreignKey = (id: string, name: string) => bookKeys.has(name) ? !/^minecraft:(?:writable|written)_book$/.test(id)
  : potionKeys.has(name) ? !isPotion(id) && id !== key("tipped_arrow") : Object.hasOwn(owners, name) && !owners[name]!.test(id);
const displayKeys = new Set(["Name", "Lore", "color"]);

const DEFAULT_LEATHER = 10511680;
/** Components that bit 32 of `HideFlags` hides, in the order of `hidden_components`. */
const additional = ["banner_patterns", "block_state", "bundle_contents", "map_id", "potion_contents", "written_book_content"].map(key);

/** Thrown for a value whose upgraded form is not known. The key then stays in `tag`. */
class Unconverted extends Error {}

function upgradeEvents(tag: NbtTag): NbtTag {
  if (tag.type !== "compound") return tag;
  const value = new Map(tag.value), click = value.get("clickEvent"), hover = value.get("hoverEvent");
  if (click) {
    const action = field(click, "action")?.value, target = field(click, "value");
    if (action !== "run_command" || target?.type !== "string") throw new Unconverted();
    value.delete("clickEvent");
    value.set("click_event", nbt.compound({ action: nbt.string(action), command: target }));
  }
  if (hover) {
    const shown = field(hover, "contents");
    if (field(hover, "action")?.value !== "show_text" || !shown) throw new Unconverted();
    value.delete("hoverEvent");
    value.set("hover_event", nbt.compound({ action: nbt.string("show_text"), value: upgradeText(shown) }));
  }
  const color = value.get("color"), args = value.get("with"), children = componentChildren(tag);
  if (color?.type === "string" && color.value.startsWith("#")) value.set("color", nbt.string(color.value.toUpperCase()));
  if (args?.type === "list") value.set("with", upgradeText(args, true));
  if (children.length) value.set("extra", upgradeText(value.get("extra")!, true));
  return nbt.compound(value);
}
/** A component as 26.3 saves it. With `each`, a list of separate components. */
function upgradeText(tag: NbtTag, each = false): NbtTag {
  if (each && tag.type === "list") {
    const value = tag.value.map(part => upgradeText(unwrapElement(part)));
    if (value.some(part => part.type !== value[0]!.type)) return nbt.list("compound", value.map(part => part.type === "compound" ? part : nbt.compound({ "": part })));
    return nbt.list(value[0]?.type ?? "end", value);
  }
  return normalizeComponent(upgradeEvents(normalizeComponent(tag)));
}
/** JSON text as a component. Undefined for a string that is not strict JSON, which the upgrade does not read as text. */
function jsonText(tag: NbtTag): NbtTag | undefined {
  if (tag.type !== "string") throw new Unconverted();
  try { JSON.parse(tag.value); } catch { return; }
  const parsed = parseComponent(tag, "json"), text = parsed && decodeComponent(parsed);
  if (!text) throw new Unconverted();
  return upgradeText(text);
}

const levels = (value: NbtTag): NbtTag | undefined => {
  const held = field(value, "levels");
  const known = held?.type === "compound" ? [...held.value].filter(([, level]) => level.value) : [];
  return known.length ? nbt.compound(new Map(known.map(([id, level]) => [id === key("sweeping") ? key("sweeping_edge") : id, level]))) : undefined;
};

function blockPredicates(value: NbtTag): NbtTag {
  const list = field(value, "predicates");
  if (list?.type !== "list") throw new Unconverted();
  return list.value.length === 1 ? list.value[0]! : list;
}

function potion(value: NbtTag): NbtTag {
  const effects = field(value, "custom_effects");
  if (value.type !== "compound" || effects?.type !== "list") return value;
  return nbt.compound(new Map(value.value).set("custom_effects", nbt.list("compound", effects.value.map(effect => {
    if (effect.type !== "compound") throw new Unconverted();
    const fields = new Map(effect.value);
    if (!fields.has("show_icon")) fields.set("show_icon", nbt.byte(numeric(fields.get("show_particles")) === 0 ? 0 : 1));
    for (const [name, usual] of [["amplifier", 0], ["duration", 0], ["ambient", 0], ["show_particles", 1]] as const) if (numeric(fields.get(name)) === usual) fields.delete(name);
    return nbt.compound(fields);
  }))));
}

function book(value: NbtTag): NbtTag {
  const pages = field(value, "pages");
  if (value.type !== "compound" || pages?.type !== "list") return value;
  return nbt.compound(new Map(value.value).set("pages", nbt.list("compound", pages.value.map(page => {
    const raw = field(page, "raw")!;
    return nbt.compound({ raw: jsonText(raw) ?? raw });
  }))));
}

/** One component of 1.20.5 in the form of 26.3, or undefined where that has none. */
function upgradeComponent(name: string, value: NbtTag): NbtTag | undefined {
  switch (name) {
    case key("custom_name"): return jsonText(value);
    case key("lore"): {
      const lines = value.type === "list" ? value.value.flatMap(line => jsonText(line) ?? []) : [];
      return lines.length ? upgradeText(nbt.list("compound", lines), true) : undefined;
    }
    case key("custom_model_data"): return nbt.compound({ floats: nbt.list("float", [nbt.float(Math.fround(Number(value.value)))]) });
    case key("unbreakable"): return nbt.compound({});
    case key("dyed_color"): return field(value, "rgb");
    case key("enchantments"): case key("stored_enchantments"): return levels(value);
    case key("can_break"): case key("can_place_on"): return blockPredicates(value);
    case key("potion_contents"): return potion(value);
    case key("written_book_content"): return book(value);
    default: return value;
  }
}

/** Keys that the rules of commands do not convert. Undefined for a value that this does not either. */
function savedKey(id: string, name: string, value: NbtTag): [name: string, value: NbtTag | undefined] | undefined {
  switch (name) {
    case "RepairCost": { const cost = numeric(value); return cost === undefined ? undefined : [key("repair_cost"), cost ? nbt.int(cost) : undefined]; }
    case "AttributeModifiers": return value.type === "list" && !value.value.length ? [key("attribute_modifiers"), value] : undefined;
    case "Trim": {
      const material = field(value, "material"), pattern = field(value, "pattern");
      if (value.type !== "compound" || value.value.size !== 2 || material?.type !== "string" || pattern?.type !== "string") return;
      return [key("trim"), nbt.compound({ material: nbt.string(namespaced(material.value)), pattern: nbt.string(namespaced(pattern.value)) })];
    }
    case "BlockStateTag": {
      const flags = ["false", "true"], texts = (one: NbtTag) => one.type === "byte" ? flags[one.value] : ["string", "short", "int"].includes(one.type) ? String(one.value) : undefined;
      if (value.type !== "compound" || [...value.value.values()].some(state => texts(state) === undefined)) return;
      return [key("block_state"), nbt.compound(new Map([...value.value].map(([state, one]) => [state, nbt.string(texts(one)!)])))];
    }
    case "SkullOwner": {
      if (id !== key("player_head") || value.type !== "compound" || [...value.value.keys()].some(part => !["Id", "Name", "Properties"].includes(part))) return;
      const owner = field(value, "Id"), title = field(value, "Name"), textures = field(value, "Properties");
      if (owner && owner.type !== "intArray" || title && title.type !== "string" || textures?.type !== "compound") return;
      const properties: NbtTag[] = [];
      for (const [property, list] of textures.value) for (const entry of list.type === "list" ? list.value : []) {
        const text = field(entry, "Value"), signature = field(entry, "Signature");
        if (text?.type !== "string") return;
        properties.push(nbt.compound({ name: nbt.string(property), value: text, ...(signature && { signature }) }));
      }
      // Java asks its servers for an owner without properties.
      if (!properties.length) return;
      return [key("profile"), nbt.compound({ name: title ?? nbt.string(""), ...(owner && { id: owner }), properties: nbt.list("compound", properties) })];
    }
  }
}

export interface SavedStack {
  /** Undefined for an empty stack. */
  stack: NbtCompound | undefined;
  /** Keys without a conversion, which stay in `tag`. */
  kept: string[];
}

export const isLegacyStack = (stack: NbtTag | undefined): stack is NbtCompound =>
  stack?.type === "compound" && !stack.value.has("components") && (stack.value.has("Count") || stack.value.has("tag"));

export function upgradeSavedStack(stack: NbtCompound): SavedStack {
  const saved = stack.value.get("id"), written = stack.value.get("tag"), settled = nbt.compound({});
  if (saved?.type !== "string") return { stack: undefined, kept: [] };
  const count = stack.value.get("Count");
  if (count) settled.value.set("count", count);
  if (!settleLegacyCount(settled)) return { stack: undefined, kept: [] };
  const id = itemId(saved.value), value = new Map(stack.value).set("id", nbt.string(id)).set("count", settled.value.get("count")!);
  value.delete("Count");
  value.delete("tag");
  if (written?.type !== "compound") return { stack: nbt.compound(value), kept: [] };

  const components = new Map<string, NbtTag>(), rest = new Map<string, NbtTag>(), data = new Map<string, NbtTag>(), tag = new Map(written.value);
  const contents = isBundle(id) ? tag.get("Items") : undefined;
  if (contents?.type === "list") {
    const inner = contents.value.map(entry => entry.type === "compound" ? upgradeSavedStack(entry) : { stack: undefined, kept: ["Items"] });
    if (inner.some(({ kept }) => kept.length)) rest.set("Items", contents);
    else {
      const stacks = inner.flatMap(({ stack: held }) => held ?? []);
      if (stacks.length) components.set(bundleContents, nbt.list("compound", stacks));
    }
    tag.delete("Items");
  }
  const map = id === key("filled_map") ? numeric(tag.get("map")) : undefined;
  if (map !== undefined) {
    components.set(key("map_id"), nbt.int(map));
    tag.delete("map");
  }
  for (const [name, one] of tag) if (foreignKey(id, name)) { data.set(name, one); tag.delete(name); }
  const display = tag.get("display"), own = display?.type === "compound" ? [...display.value].filter(([name]) => !displayKeys.has(name)) : [];
  if (display?.type === "compound" && own.length) {
    data.set("display", nbt.compound(new Map(own)));
    tag.set("display", nbt.compound(new Map([...display.value].filter(([name]) => displayKeys.has(name)))));
  }
  // The hidden parts are listed below.
  const flags = numeric(tag.get("HideFlags")) ?? 0;
  tag.delete("HideFlags");

  // Key by key, so that a value without a conversion keeps only its own key. A book and a potion need all of theirs.
  const together = [...tag.keys()].filter(name => bookKeys.has(name) || potionKeys.has(name));
  const groups = [...(together.length ? [together] : []), ...[...tag.keys()].filter(name => !together.includes(name)).map(name => [name])];
  for (const group of groups) {
    const part = nbt.compound(new Map(group.map(name => [name, tag.get(name)!])));
    const converted = legacyTagComponents(id, part);
    try {
      const parts: [string, NbtTag | undefined][] = [];
      for (const [name, one] of converted.rest.value) {
        const known = savedKey(id, name, one);
        if (!known) throw new Unconverted();
        parts.push(known);
      }
      for (const [name, one] of converted.components) {
        if (name === key("custom_data") && one.type === "compound") for (const [mine, held] of one.value) data.set(mine, held);
        else parts.push([name, upgradeComponent(name, one)]);
      }
      // Without a known enchantment the upgrade leaves the glint.
      if (group[0] === "Enchantments" && tag.get("Enchantments")?.type === "list" && !parts.some(([, one]) => one)) parts.push([key("enchantment_glint_override"), nbt.byte(1)]);
      for (const [name, one] of parts) if (one) components.set(name, one);
    } catch (error) {
      if (!(error instanceof Unconverted)) throw error;
      for (const name of group) rest.set(name, tag.get(name)!);
    }
  }
  if (flags & 64 && !components.has(key("dyed_color"))) components.set(key("dyed_color"), nbt.int(DEFAULT_LEATHER));
  const hides = (bit: number, name: string, always = false) => flags & bit && (always || components.has(key(name))) ? [key(name)] : [];
  const hidden = [
    ...hides(1, "enchantments", true), ...hides(32, "stored_enchantments"), ...hides(4, "unbreakable"), ...hides(16, "can_place_on"), ...hides(8, "can_break"),
    ...hides(64, "dyed_color"), ...hides(128, "trim"), ...(flags & 32 ? additional.filter(name => components.has(name)) : []),
  ];
  if (hidden.length) components.set(key("tooltip_display"), nbt.compound({ hidden_components: nbt.list("string", hidden.map(nbt.string)) }));
  if (data.size) components.set(key("custom_data"), nbt.compound(data));
  if (components.size) value.set("components", nbt.compound(components));
  if (rest.size) value.set("tag", nbt.compound(rest));
  return { stack: nbt.compound(value), kept: [...rest.keys()] };
}
