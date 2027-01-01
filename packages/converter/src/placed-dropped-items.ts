// Saved dropped items (#1201). The runtime spawns them the way it runs `summon item` (#964), with the saved counters and motion.
import {
  bannerData, child, isLegacyStack, lossWarnings, savedStackSpec, storeSpec, updateEntityField, upgradeSavedStack,
  type EntityFieldUpdate, type MappingLookup, type NbtCompound, type NbtTag, type SavedItem, type SavedSpec, type StackSpec, type StoredSpec, type TextFormat,
} from "@je2be/core";

const namespaced = (id: string): string => id.includes(":") ? id : "minecraft:" + id;
const number = (tag: NbtTag | undefined): number | undefined => typeof tag?.value === "number" && Number.isFinite(tag.value) ? tag.value : undefined;
const adventureLoss = "落下アイテムの壊せる・置けるブロックを再現できない";
/** Whether a warning of a saved item says that players in adventure mode cannot use it. */
export const losesSavedAdventureUse = (reason: string): boolean => reason.startsWith(adventureLoss);
const adventure = new Set(["minecraft:can_break", "minecraft:can_place_on"]);
const counters = ["Age", "PickupDelay", "Owner", "Thrower"] as const;
/** Java's full health of a dropped item. */
const fullHealth = 5;

/** A stack that an entity holds, of any supported version. `kept` are the keys of an old tag that have no component. */
export function readSavedStack(saved: NbtTag | undefined, format: TextFormat, blocks: MappingLookup | undefined): (SavedSpec & { kept: string[] }) | string | undefined {
  const upgraded = isLegacyStack(saved) ? upgradeSavedStack(saved) : undefined;
  // The upgrade of an old tag also parses its JSON texts.
  const read = savedStackSpec(upgraded ? upgraded.stack : saved, upgraded ? "snbt" : format, block => blocks?.placementRows(block).map(row => row.bedrock.id));
  return typeof read === "object" ? { ...read, kept: upgraded?.kept ?? [] } : read;
}

/** The stack with the ID that the runtime makes it from, or undefined without one. */
export function bedrockSpec(spec: StackSpec, bedrockId: (id: string) => string | undefined): StoredSpec | undefined {
  // The runtime makes a banner from its Java ID, as its colors share one Bedrock ID (#1468).
  const id = bannerData(spec.id) !== undefined ? spec.id : bedrockId(spec.book ? "minecraft:writable_book" : spec.id);
  return id ? storeSpec({ ...spec, id }) : undefined;
}

/** The item, with what is left out of it, or why it cannot be placed. */
export function savedItem(entity: NbtCompound, format: TextFormat, bedrockId: (id: string) => string | undefined,
  blocks: MappingLookup | undefined): { item: SavedItem; issues: [field: string, reason: string][] } | { error: string } {
  const issues: [string, string][] = [], saved = child(entity, "Item");
  const read = readSavedStack(saved, format, blocks);
  if (!read) return { error: "落下アイテムの中身がなく、Java でも読み込むと消える" };
  if (typeof read === "string") return { error: `落下アイテムを再現できない: ${read}` };
  for (const key of read.kept) issues.push([`Item.tag.${key}`, `落下アイテムのデータを再現できない: ${key}`]);
  for (const name of read.rejected) issues.push([`Item.components.${name}`, `${adventure.has(namespaced(name)) ? adventureLoss : "落下アイテムのデータを再現できない"}: ${name}`]);
  for (const loss of lossWarnings(read.losses)) issues.push(["Item", `落下アイテムの${loss}`]);
  const stack = bedrockSpec(read.spec, bedrockId);
  if (!stack) return { error: `落下アイテムの ${read.spec.id} を Script API で一意に扱える BE のアイテム ID がない` };

  const fields: EntityFieldUpdate = { age: 0, pickupDelay: 0 };
  for (const key of counters) {
    const tag = child(entity, key);
    if (tag) updateEntityField(fields, key, { path: [{ kind: "key", key }], value: tag }, undefined, false, format, "minecraft:item");
  }
  const motion = child(entity, "Motion"), values = motion?.type === "list" ? motion.value.map(part => number(part) ?? 0) : [];
  // Java drops a component beyond 10 when it loads an entity.
  const [x = 0, y = 0, z = 0] = values.map(value => Math.abs(value) > 10 ? 0 : value);
  const health = number(child(entity, "Health"));
  if (health !== undefined && health !== fullHealth) issues.push(["Health", "落下アイテムの体力（Health）は BE で設定できない"]);
  return {
    item: {
      stack, fields, motion: [x, y, z], ...(number(child(entity, "NoGravity")) && { noGravity: true as const }),
    }, issues,
  };
}
