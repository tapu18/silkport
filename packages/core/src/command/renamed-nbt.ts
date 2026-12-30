import { legacyItemFields } from "../features/entity_nbt/equipment.ts";
import { nbt, type NbtCompound, type NbtTag } from "../nbt/nbt.ts";
import type { ArgumentValue, NbtPathNode } from "./arguments.ts";
import { mapSelectorNbt, normalizeArguments } from "./normalize-arguments.ts";
import type { CommandNormalization } from "./normalize-command.ts";
import type { CommandIR, ParsedNode } from "./parser.ts";
import { renamedAt, type RenameRelease } from "./renamed-ids.ts";

// Renamed blocks and items in the arguments and the NBT of commands (#1461, #1545, #1667).

/** The parts of NBT that Java itself reads. A key that a map chose for itself is in none of them. */
type Place = "data" | "stack" | "equipment" | "tag" | "display" | "texts" | "block" | "side" | "ids" | "components" | "blocks" | "slots";
type Places = Readonly<Record<string, Place>>;

const keysTo = (place: Place, keys: string[]): Places => Object.fromEntries(keys.map(key => [key, place]));

/** Where a key of an entity, a block entity or a stack leads, in the forms of all releases. Lists are looked through. */
const places: Partial<Record<Place, Places>> = {
  data: {
    ...keysTo("stack", ["Item", "SelectedItem", "item", "Inventory", "EnderItems", "HandItems", "ArmorItems", "Items", "RecordItem", "Book",
      // Their names after the 1.21.5 boundary.
      ...legacyItemFields.values()]),
    ...keysTo("block", ["BlockState", "block_state", "blockState", "carriedBlockState", "inBlockState", "DisplayState"]),
    equipment: "equipment", Passengers: "data", TileEntityData: "data", CustomName: "texts", text: "texts", front_text: "side", back_text: "side",
  },
  stack: { tag: "tag", id: "ids", components: "components" },
  tag: { display: "display", BlockEntityTag: "data", EntityTag: "data", Items: "stack", ChargedProjectiles: "stack", CanPlaceOn: "ids", CanDestroy: "ids", pages: "texts" },
  // Without the namespace, which commands may leave out.
  components: {
    can_break: "blocks", can_place_on: "blocks", bundle_contents: "stack", charged_projectiles: "stack", use_remainder: "stack",
    container: "slots", block_entity_data: "data", entity_data: "data",
  },
  blocks: { predicates: "blocks", blocks: "ids" },
  slots: { item: "stack" },
  display: { Name: "texts", Lore: "texts" },
  block: { Name: "ids" },
  side: { messages: "texts" },
};

function placeOf(place: Place, key: string): Place | undefined {
  if (place === "equipment") return "stack";
  const next = places[place], name = place === "components" ? key.replace(/^minecraft:/, "") : key;
  return next && Object.hasOwn(next, name) ? next[name] : undefined;
}

/** Java saves the texts of entities and signs in its own form, so a condition is compared with that and stays as written. */
const ownForm = (key: string, place: Place): boolean => place === "texts" && (key === "CustomName" || key === "text" || key === "messages");

/** Where a path into an entity or a block leads, or undefined for data that Java does not read. */
function placeAt(path: readonly NbtPathNode[]): Place | undefined {
  let place: Place = "data";
  for (const node of path) {
    if (node.kind !== "key") continue;
    const next = placeOf(place, node.key);
    if (!next) return;
    place = next;
  }
  return place;
}

const targets = new Set(["entity", "block"]);

export interface IdRenamer {
  /** The NBT of an entity or a block entity. */
  data: (data: NbtCompound) => NbtCompound;
  /** The `tag` of an item up to Java 1.20.4. `written`: Java completes an ID without a namespace, while a condition without it matches nothing. */
  itemTag: (tag: NbtCompound, written?: boolean) => NbtCompound;
  /** A saved block, `{Name, Properties}`. */
  block: (block: NbtTag) => NbtTag;
  /** The arguments of a command. Values of command storage are the map's own data and stay. */
  command: (ir: CommandIR) => CommandNormalization;
}

/** Rewrites the names that the release `to` changed. `text` rewrites the texts that Java reads, where that release changed them too. */
export function idRenamer(to: RenameRelease, text?: (text: string) => string | undefined): IdRenamer {
  const renamed = (id: string): string => renamedAt(id, to);

  function renamedName(name: string, written: boolean): string {
    // `CanPlaceOn` and `CanDestroy` name blocks with their states.
    const [, id = name, rest = ""] = /^([^[{]*)([[{].*)$/s.exec(name) ?? [];
    const full = written && !/[:#]/.test(id) ? "minecraft:" + id : id, current = renamed(full);
    return current === full ? name : current + rest;
  }

  function upgrade(tag: NbtTag, place: Place, written: boolean): NbtTag {
    if (tag.type === "list") {
      const value = tag.value.map(child => upgrade(child, place, written));
      return value.some((child, index) => child !== tag.value[index]) ? { ...tag, value } : tag;
    }
    if (tag.type === "string") {
      // The item of a particle and the block of one can be a bare ID.
      const current = place === "ids" || place === "block" || place === "stack" ? renamedName(tag.value, written) : place === "texts" ? text?.(tag.value) : undefined;
      return current === undefined || current === tag.value ? tag : nbt.string(current);
    }
    if (tag.type !== "compound") return tag;
    let value: Map<string, NbtTag> | undefined;
    for (const [key, child] of tag.value) {
      const next = placeOf(place, key);
      if (!next || !written && ownForm(key, next)) continue;
      const upgraded = upgrade(child, next, written);
      if (upgraded !== child) (value ??= new Map(tag.value)).set(key, upgraded);
    }
    return value ? { type: "compound", value } : tag;
  }

  function upgradePath(path: NbtPathNode[]): NbtPathNode[] {
    const result = path.map((node, index): NbtPathNode => {
      const place = node.kind === "filter" ? placeAt(path.slice(0, index)) : undefined;
      if (node.kind !== "filter" || !place) return node;
      const filter = upgrade(node.filter, place, false);
      return filter === node.filter ? node : { ...node, filter };
    });
    return result.some((node, index) => node !== path[index]) ? result : path;
  }

  /** The components of an item argument, or the tests of an item predicate. */
  function upgradeComponents<T extends { key: string; value?: NbtTag }>(components: T[], written: boolean): T[] {
    const result = components.map(component => {
      const place = component.value && placeOf("components", component.key), value = place && upgrade(component.value!, place, written);
      return !value || value === component.value ? component : { ...component, value };
    });
    return result.some((component, index) => component !== components[index]) ? result : components;
  }

  function upgradeValue(nodes: ParsedNode[], index: number, owner: string): ArgumentValue | undefined {
    const { value, parser } = nodes[index]!;
    switch (value?.kind) {
      case "block": {
        const id = value.tag ? value.id : renamed(value.id);
        // A block predicate compares its NBT, and `setblock` and `fill` write theirs.
        const data = value.nbt && upgrade(value.nbt, "data", parser === "minecraft:block_state");
        return id === value.id && data === value.nbt ? undefined : { ...value, id, ...(data && { nbt: data }) };
      }
      case "item": case "itemPredicate": {
        const id = value.tag ? value.id : renamed(value.id), written = value.kind === "item";
        const legacyTag = value.legacyTag && upgrade(value.legacyTag, "tag", written) as NbtCompound, own = { id, ...(legacyTag && { legacyTag }) };
        const same = id === value.id && legacyTag === value.legacyTag;
        if (value.kind === "item") {
          const components = upgradeComponents(value.components, true);
          return same && components === value.components ? undefined : { ...value, ...own, components };
        }
        // Tests are read as components, so that Java completes their IDs too.
        const alternatives = value.alternatives.map(tests => upgradeComponents(tests, true));
        return same && alternatives.every((tests, i) => tests === value.alternatives[i]) ? undefined : { ...value, ...own, alternatives };
      }
      case "particle": {
        const options = value.options && upgrade(value.options, "data", true);
        return options === value.options ? undefined : { ...value, options: options! };
      }
      case "selector": return mapSelectorNbt(value, pattern => upgrade(pattern, "data", false) as NbtCompound);
      case "nbtPath": {
        if (!targets.has(nodes[index - 2]?.name ?? "")) return;
        const path = upgradePath(value.path);
        return path === value.path ? undefined : { ...value, path };
      }
      case "nbt": {
        if (owner !== "summon" && !(owner === "data" && targets.has(nodes[1]?.name ?? ""))) return;
        const target = owner === "data" && nodes[0]?.name === "modify" && nodes[3]?.value?.kind === "nbtPath" ? nodes[3].value.path : [];
        const place = placeAt(target), upgraded = place && upgrade(value.value, place, true);
        return !upgraded || upgraded === value.value ? undefined : { ...value, value: upgraded };
      }
    }
  }

  return {
    data: data => upgrade(data, "data", true) as NbtCompound,
    itemTag: (tag, written = true) => upgrade(tag, "tag", written) as NbtCompound,
    block: block => block.type === "compound" ? upgrade(block, "block", true) : block,
    command: ir => normalizeArguments(ir, upgradeValue),
  };
}
