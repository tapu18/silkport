import { modifierId, NAMED_MODIFIER_IDS } from "../../command/normalize-1-21.ts";
import { currentId } from "../../command/renamed-ids.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { componentChildren, decodeComponent, normalizeComponent, parseComponent, unwrapElement } from "../text/component.ts";

// The components of a stack that a world of Java 1.20.5 to 1.21.4 saved, as Java 26.4.1 reads them after its upgrade (#1993, #994).
// Compared with those versions in packages/bridge/src/saved-display-components.servers.test.ts.

const key = (name: string) => "minecraft:" + name;
const field = (tag: NbtTag | undefined, name: string) => tag?.type === "compound" ? tag.value.get(name) : undefined;
const numeric = (tag: NbtTag | undefined) => typeof tag?.value === "number" ? tag.value : undefined;
const without = (tag: NbtCompound, name: string) => nbt.compound(new Map([...tag.value].filter(([one]) => one !== name)));

/** Thrown for a value whose upgraded form is not known. The value then stays as it was saved. */
export class Unconverted extends Error {}

/** A number of JSON text in the smallest type that holds it, as Java turns JSON into NBT. */
function jsonNumber(tag: NbtTag): NbtTag {
  if (tag.type === "double") return Math.fround(tag.value) === tag.value ? nbt.float(tag.value) : tag;
  if (tag.type !== "int") return tag;
  return tag.value << 24 >> 24 === tag.value ? nbt.byte(tag.value) : tag.value << 16 >> 16 === tag.value ? nbt.short(tag.value) : tag;
}

/** The event, or undefined for one that the upgrade removes. */
function clickEvent(click: NbtTag): NbtTag | undefined {
  const action = field(click, "action")?.value, target = field(click, "value");
  if (typeof action !== "string" || target?.type !== "string") throw new Unconverted();
  const event = (name: string, value: NbtTag) => nbt.compound({ action: nbt.string(action), [name]: value });
  switch (action) {
    case "run_command": case "suggest_command": return event("command", target);
    case "copy_to_clipboard": return event("value", target);
    case "open_url":
      if (/\s/.test(target.value)) return;
      if (!/^https?:\/\/[\w.-]+(?::\d+)?(?:[/?#][\w\-.~:/?#@!$&'()*+,;=]*)?$/.test(target.value)) throw new Unconverted();
      return event("url", target);
    case "change_page": return /^[+-]?\d{1,9}$/.test(target.value) ? event("page", nbt.int(Math.max(1, Number(target.value)))) : undefined;
  }
  throw new Unconverted();
}

function hoverEvent(hover: NbtTag): NbtTag {
  const action = field(hover, "action")?.value, shown = field(hover, "contents");
  if (!shown) throw new Unconverted();
  if (action === "show_text") return nbt.compound({ action: nbt.string(action), value: upgradeText(shown) });
  if (shown.type !== "compound") throw new Unconverted();
  const only = (...names: string[]) => { if ([...shown.value.keys()].some(name => !names.includes(name))) throw new Unconverted(); };
  if (action === "show_item") {
    // The types of the components are lost in JSON.
    only("id", "count");
    const id = field(shown, "id"), count = field(shown, "count");
    if (id?.type !== "string") throw new Unconverted();
    return singleStack(nbt.compound({ action: nbt.string(action), id: nbt.string(currentId(id.value, "1.20.5")), ...(count && { count }) }));
  }
  if (action === "show_entity") {
    only("type", "id", "name");
    const type = field(shown, "type"), uuid = field(shown, "id"), name = field(shown, "name");
    if (type?.type !== "string" || uuid?.type !== "list" || uuid.value.length !== 4 || uuid.value.some(part => part.type !== "int")) throw new Unconverted();
    return nbt.compound({ action: nbt.string(action), id: type, uuid: { type: "intArray", value: Int32Array.from(uuid.value, part => Number(part.value)) }, ...(name && { name: upgradeText(name) }) });
  }
  throw new Unconverted();
}

function upgradeEvents(tag: NbtTag): NbtTag {
  if (tag.type !== "compound") return tag;
  const value = new Map(tag.value), click = value.get("clickEvent"), hover = value.get("hoverEvent");
  if (click) {
    const event = clickEvent(click);
    value.delete("clickEvent");
    if (event) value.set("click_event", event);
  }
  if (hover) {
    value.delete("hoverEvent");
    value.set("hover_event", hoverEvent(hover));
  }
  const color = value.get("color"), args = value.get("with"), separator = value.get("separator"), children = componentChildren(tag);
  if (color?.type === "string" && color.value.startsWith("#")) value.set("color", nbt.string(color.value.toUpperCase()));
  if (args?.type === "list") value.set("with", upgradeText(nbt.list("compound", args.value.map(arg => jsonNumber(unwrapElement(arg)))), true));
  if (separator) value.set("separator", upgradeText(separator));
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
  let exact = true;
  // A long is not read from JSON with its type.
  try { JSON.parse(tag.value, (_, part: unknown) => { if (typeof part === "number" && Number.isInteger(part) && Math.abs(part) > 0x7fffffff) exact = false; return part; }); } catch { return; }
  if (!exact) throw new Unconverted();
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
    if (page.type !== "compound") throw new Unconverted();
    return nbt.compound(new Map([...page.value].map(([side, text]) => [side, jsonText(text) ?? text])));
  }))));
}

/** The modifiers of 1.20.5 with a UUID and a name, or of 1.21 with an ID. Of those that get one ID, the last stays. */
function attributeModifiers(value: NbtTag): NbtTag {
  const list = field(value, "modifiers");
  if (list?.type !== "list") throw new Unconverted();
  const modifiers = new Map<string, NbtTag>();
  for (const [index, entry] of list.value.entries()) {
    const type = field(entry, "type"), uuid = field(entry, "uuid"), name = field(entry, "name")?.value;
    if (entry.type !== "compound" || type?.type !== "string") throw new Unconverted();
    const fields = new Map(entry.value).set("type", nbt.string(type.value.replace(/^minecraft:(?:generic|player|zombie)\./, "minecraft:")));
    if (uuid) {
      if (uuid.type !== "intArray" || uuid.value.length !== 4) throw new Unconverted();
      const named = typeof name === "string" ? NAMED_MODIFIER_IDS.get(name) : undefined, id = named ? key(named) : modifierId(uuid.value);
      fields.delete("uuid");
      fields.delete("name");
      modifiers.set(id, nbt.compound(fields.set("id", nbt.string(id))));
    } else modifiers.set(String(index), nbt.compound(fields));
  }
  return nbt.list("compound", [...modifiers.values()]);
}

/** Arrays under these names as lists, at any depth. */
function arraysAsLists(tag: NbtTag, names: readonly string[]): NbtTag {
  if (tag.type === "list") return nbt.list(tag.elementType, tag.value.map(entry => arraysAsLists(entry, names)));
  if (tag.type !== "compound") return tag;
  return nbt.compound(new Map([...tag.value].map(([name, value]) => [name, !names.includes(name) ? arraysAsLists(value, names)
    : value.type === "intArray" ? nbt.list("int", Array.from(value.value, nbt.int)) : value.type === "byteArray" ? nbt.list("byte", Array.from(value.value, nbt.byte)) : value])));
}

/** The NBT of an entity or a block in a component. Only its name is converted, so nothing else may need it. */
function heldData(value: NbtTag): NbtTag {
  if (value.type !== "compound") throw new Unconverted();
  return nbt.compound(new Map([...value.value].map(([name, one]) => {
    if (name === "CustomName") return [name, jsonText(one) ?? one];
    if (one.type === "compound" || one.type === "list" && ["compound", "list"].includes(one.elementType) || one.type === "string" && /^\s*["[{]/.test(one.value)) throw new Unconverted();
    return [name, one];
  })));
}

/** A stack inside a component of 26.3, which leaves out a count of 1. */
export const singleStack = (stack: NbtCompound): NbtCompound => numeric(stack.value.get("count")) === 1 ? without(stack, "count") : stack;

/** A compound with the named sounds where it has none. */
const withUsual = (value: NbtTag, sounds: Record<string, string>): NbtTag => value.type !== "compound" ? value
  : nbt.compound(new Map([...Object.entries(sounds).map(([name, id]): [string, NbtTag] => [name, nbt.string(key(id))]), ...value.value]));

/** One component of 1.20.5 to 1.21.4 in the form of 26.4.1, or undefined where that has none. */
export function upgradeComponent(name: string, value: NbtTag): NbtTag | undefined {
  switch (name) {
    case key("custom_name"): case key("item_name"): return jsonText(value);
    case key("lore"): {
      const lines = value.type === "list" ? value.value.flatMap(line => jsonText(line) ?? []) : [];
      return lines.length ? upgradeText(nbt.list("compound", lines), true) : undefined;
    }
    case key("custom_model_data"): return typeof value.value === "number" ? nbt.compound({ floats: nbt.list("float", [nbt.float(Math.fround(value.value))]) }) : arraysAsLists(value, ["flags", "colors"]);
    case key("unbreakable"): return nbt.compound({});
    case key("dyed_color"): return field(value, "rgb");
    case key("enchantments"): case key("stored_enchantments"): return levels(value);
    case key("can_break"): case key("can_place_on"): return blockPredicates(value);
    case key("trim"): return value.type === "compound" ? without(value, "show_in_tooltip") : value;
    case key("jukebox_playable"): return field(value, "song") ?? value;
    case key("potion_contents"): return potion(value);
    case key("written_book_content"): return book(value);
    case key("attribute_modifiers"): return attributeModifiers(value);
    case key("fireworks"): case key("firework_explosion"): return arraysAsLists(value, ["colors", "fade_colors"]);
    case key("lock"): return value.type === "string" ? nbt.compound({ components: nbt.compound({ [key("custom_name")]: nbt.string(JSON.stringify(value.value)) }) }) : value;
    case key("pot_decorations"): {
      if (value.type !== "list" || value.value.length !== 4) throw new Unconverted();
      return nbt.compound(Object.fromEntries(["back", "left", "right", "front"].map((side, index) => [side, nbt.compound({ id: value.value[index]! })])));
    }
    case key("entity_data"): case key("block_entity_data"): return heldData(value);
    case key("bees"):
      if (value.type !== "list") throw new Unconverted();
      return nbt.list("compound", value.value.map(bee => {
        const data = field(bee, "entity_data");
        return bee.type === "compound" && data ? nbt.compound(new Map(bee.value).set("entity_data", heldData(data))) : bee;
      }));
    // 26.4 saves these sounds even when they are the usual ones.
    case key("consumable"): return withUsual(value, { sound: "entity.generic.eat" });
    case key("equippable"): return withUsual(value, { equip_sound: "item.armor.equip_generic", shearing_sound: "item.shears.snip" });
    case key("map_color"): return;
    default: return value;
  }
}

/** Components that `hide_additional_tooltip` (bit 32 of `HideFlags`) hides. */
export const additionalTooltips = [
  "banner_patterns", "bees", "block_entity_data", "block_state", "bundle_contents", "charged_projectiles", "container", "container_loot", "firework_explosion",
  "fireworks", "instrument", "map_id", "pot_decorations", "potion_contents", "written_book_content",
].map(key);

/** The list of `tooltip_display`, in the order of the `HashSet` in which Java's upgrade collects it. */
export function hiddenComponents(names: readonly string[]): NbtTag {
  let size = 16;
  while (names.length > size * 0.75) size *= 2;
  const slot = (name: string) => {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = Math.imul(hash, 31) + name.charCodeAt(i) | 0;
    return (hash ^ hash >>> 16) & size - 1;
  };
  return nbt.list("string", [...names].sort((a, b) => slot(a) - slot(b)).map(nbt.string));
}

/** Items that 26.4.1 gives a `consumable` with only the usual sound, which their saved stack then leaves out. From the item components report. */
export const PLAIN_FOOD: ReadonlySet<string> = new Set([
  "apple", "baked_potato", "beef", "beetroot", "beetroot_soup", "bread", "carrot", "cod", "cooked_beef", "cooked_chicken", "cooked_cod", "cooked_mutton", "cooked_porkchop", "cooked_rabbit", "cooked_salmon",
  "cookie", "glow_berries", "golden_carrot", "melon_slice", "mushroom_stew", "mutton", "porkchop", "potato", "pumpkin_pie", "rabbit", "rabbit_stew", "salmon", "suspicious_stew", "sweet_berries", "tropical_fish",
].map(key));

/** `food` before 1.21.2, which also held what `consumable` has now. */
function upgradeFood(id: string, value: NbtTag): [string, NbtTag][] {
  const effects = field(value, "effects"), seconds = field(value, "eat_seconds");
  // Only 1.21 and 1.21.1 have what the item turns into.
  if (value.type !== "compound" || value.value.has("using_converts_to")) throw new Unconverted();
  const consumable = nbt.compound({
    ...(seconds && { consume_seconds: seconds }),
    ...(effects?.type === "list" && effects.value.length && { on_consume_effects: nbt.list("compound", effects.value.map(entry => {
      const effect = field(entry, "effect"), probability = field(entry, "probability");
      if (!effect) throw new Unconverted();
      return nbt.compound({ type: nbt.string(key("apply_effects")), effects: nbt.list("compound", [effect]), ...(probability && { probability }) });
    })) }),
  });
  const food: [string, NbtTag] = [key("food"), without(without(value, "effects"), "eat_seconds")];
  return consumable.value.size || !PLAIN_FOOD.has(id) ? [food, [key("consumable"), upgradeComponent(key("consumable"), consumable)!]] : [food];
}

const CONSUMABLE_DATA_VERSION = 4080; // 1.21.2
const FLAT_DATA_VERSION = 4325; // 1.21.5
const removedNames = new Set(["hide_tooltip", "hide_additional_tooltip", "map_color"].map(name => "!" + key(name)));

/** Whether a stack has the components of 1.20.5 to 1.21.4, by the version of its world. */
export const hasOldComponents = (stack: NbtTag | undefined, dataVersion: number | undefined): stack is NbtCompound =>
  stack?.type === "compound" && stack.value.get("id")?.type === "string" && dataVersion !== undefined && dataVersion < FLAT_DATA_VERSION;

/** A stack that Java 1.20.5 to 1.21.4 saved, and the names of the components that stay as they are, without a conversion. */
export function upgradeComponentStack(stack: NbtCompound, dataVersion: number): { stack: NbtCompound; kept: string[] } {
  const id = currentId(String(stack.value.get("id")!.value), "1.20.5"), saved = stack.value.get("components");
  const value = new Map(stack.value).set("id", nbt.string(id));
  if (saved?.type !== "compound") return { stack: nbt.compound(value), kept: [] };

  /** A stack in a component, where everything has to convert. */
  const inner = (tag: NbtTag | undefined): NbtCompound => {
    if (tag?.type !== "compound" || tag.value.get("id")?.type !== "string") throw new Unconverted();
    const held = upgradeComponentStack(tag, dataVersion);
    if (held.kept.length) throw new Unconverted();
    return singleStack(held.stack);
  };
  const upgrade = (name: string, one: NbtTag): [string, NbtTag | undefined][] => {
    switch (name) {
      case key("bundle_contents"): case key("charged_projectiles"):
        if (one.type !== "list") throw new Unconverted();
        return [[name, nbt.list("compound", one.value.map(inner))]];
      case key("container"):
        if (one.type !== "list") throw new Unconverted();
        return [[name, nbt.list("compound", one.value.map(slot => {
          if (slot.type !== "compound") throw new Unconverted();
          return nbt.compound(new Map(slot.value).set("item", inner(slot.value.get("item"))));
        }))]];
      case key("use_remainder"): return [[name, inner(one)]];
      case key("food"): return dataVersion < CONSUMABLE_DATA_VERSION ? upgradeFood(id, one) : [[name, one]];
      case key("fire_resistant"): return [[key("damage_resistant"), nbt.compound({ types: nbt.string("#minecraft:is_fire") })]];
      // The usual horn of 26.3, which 1.21.4 had to name.
      case key("instrument"): return [[name, id === key("goat_horn") && one.value === key("ponder_goat_horn") ? undefined : one]];
      default: return [[name, upgradeComponent(name, one)]];
    }
  };

  const components = new Map<string, NbtTag>(), hidden = new Set<string>(), kept: string[] = [];
  for (const [name, one] of saved.value) {
    if (name === key("hide_tooltip") || name === key("hide_additional_tooltip") || removedNames.has(name)) continue;
    try {
      // 26.3 dropped the removal of `fire_resistant` (#994).
      const parts = name === "!" + key("fire_resistant") ? [["!" + key("damage_resistant"), one] as const] : name.startsWith("!") ? [[name, one] as const] : upgrade(name, one);
      if (numeric(field(one, "show_in_tooltip")) === 0 && name !== key("custom_data")) hidden.add(name);
      for (const [target, part] of parts) if (part) components.set(target, part);
    } catch (error) {
      if (!(error instanceof Unconverted)) throw error;
      components.set(name, one);
      kept.push(name);
    }
  }
  if (saved.value.has(key("hide_additional_tooltip"))) for (const name of additionalTooltips) if (saved.value.has(name)) hidden.add(name);
  const hide = saved.value.has(key("hide_tooltip"));
  if (hide || hidden.size) components.set(key("tooltip_display"), nbt.compound({ ...(hide && { hide_tooltip: nbt.byte(1) }), ...(hidden.size && { hidden_components: hiddenComponents([...hidden]) }) }));
  if (components.size) value.set("components", nbt.compound(components)); else value.delete("components");
  return { stack: nbt.compound(value), kept };
}
