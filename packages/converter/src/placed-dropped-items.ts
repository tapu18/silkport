// Saved dropped items (#1201). The runtime spawns them the way it runs `summon item` (#964), with the saved counters and motion.
import {
  bannerData, child, componentStackSpec, isLegacyStack, legacyDisplayModelData, lossWarnings, nbt, serializeStorage, updateEntityField, upgradeSavedStack,
  type EntityFieldUpdate, type Losses, type MappingLookup, type NbtCompound, type NbtTag, type SavedItem, type StackSpec, type TextFormat,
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

/** The item, with what is left out of it, or why it cannot be placed. */
export function savedItem(entity: NbtCompound, format: TextFormat, bedrockId: (id: string) => string | undefined,
  blocks: MappingLookup | undefined): { item: SavedItem; issues: [field: string, reason: string][] } | { error: string } {
  const issues: [string, string][] = [], saved = child(entity, "Item");
  const upgraded = isLegacyStack(saved) ? upgradeSavedStack(saved) : undefined, current = upgraded ? upgraded.stack : saved;
  // Before 1.21.4 the model data was one number.
  const stack = current && child(legacyDisplayModelData(nbt.compound({ item: current })), "item");
  const id = child(stack, "id"), count = Math.trunc(number(child(stack, "count")) ?? 1);
  if (id?.type !== "string" || namespaced(id.value) === "minecraft:air" || count < 1) return { error: "落下アイテムの中身がなく、Java でも読み込むと消える" };
  const java = namespaced(id.value);
  for (const key of upgraded?.kept ?? []) issues.push([`Item.tag.${key}`, `落下アイテムのデータを再現できない: ${key}`]);

  const components = child(stack, "components"), kept = nbt.compound({});
  // The upgrade of an old tag also parses its JSON texts.
  const json = !upgraded && format === "json";
  const read = (part: NbtCompound, losses?: Losses) => componentStackSpec(java, part, json, block => blocks?.placementRows(block).map(row => row.bedrock.id), losses);
  for (const [name, value] of components?.type === "compound" ? components.value : []) {
    if (typeof read(nbt.compound({ [name]: value })) !== "string") kept.value.set(name, value);
    else issues.push([`Item.components.${name}`, `${adventure.has(namespaced(name)) ? adventureLoss : "落下アイテムのデータを再現できない"}: ${name}`]);
  }
  const losses: Losses = { looks: [], effects: [] }, spec = read(kept, losses);
  if (typeof spec === "string") return { error: `落下アイテムを再現できない: ${spec}` };
  for (const loss of lossWarnings(losses)) issues.push(["Item", `落下アイテムの${loss}`]);
  const { customData, compared, ...rest }: StackSpec = spec;
  // The runtime makes a banner from its Java ID, as its colors share one Bedrock ID (#1468).
  const bedrock = bannerData(java) !== undefined ? java : bedrockId(rest.book ? "minecraft:writable_book" : java);
  if (!bedrock) return { error: `落下アイテムの ${java} を Script API で一意に扱える BE のアイテム ID がない` };
  const data = new Map([...compared?.value ?? [], ...(customData ? [["minecraft:custom_data", customData] as const] : [])]);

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
      stack: { ...rest, amount: count, id: bedrock, ...(data.size && { components: serializeStorage(nbt.compound(data)) }) },
      fields, motion: [x, y, z], ...(number(child(entity, "NoGravity")) && { noGravity: true as const }),
    }, issues,
  };
}
