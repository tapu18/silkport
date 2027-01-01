import type { NbtTag } from "../../nbt/nbt.ts";
import { lossWarnings } from "../item/components.ts";
import { storeSpec, type SavedSpec, type StoredSpec } from "../item/stored-spec.ts";

/** `slot` is the Script API equipment slot name. */
export interface EquipmentItem {
  slot: string; type: string; count: number; damage?: number;
  /** The whole stack, when it has more than an ID, a count and damage (#1166). Its ID is that of `type`. */
  stack?: StoredSpec;
}
export interface InitialStateIssue<Reason extends string = string> { field: string; reason: Reason; approximation?: true }

/** Every reason of `javaEquipment`. The converter classifies each entry (#1301). */
export const equipmentReasons = {
  slotOrCount: (id: string) => `${id} のスロットまたはデータ値は未対応` as const,
  extraData: (id: string) => `${id} の追加データを省略` as const,
  component: (id: string, name: string) => `${id} の ${name} の追加データを省略` as const,
  loss: (text: string) => `装備の${text}` as const,
};
export type EquipmentReason = ReturnType<typeof equipmentReasons[keyof typeof equipmentReasons]>;

/** What a worn item does in Java. Bedrock wears a plain item, and the runtime keeps the rest for conditions, copies and the time when it is taken off. */
const wornEffects = [["enchantments", "minecraft:enchantments"], ["unbreakable", "minecraft:unbreakable"]] as const;
function specLosses({spec, losses}: SavedSpec): string[] {
  const effects = wornEffects.flatMap(([key, name]) => key === "enchantments" ? spec.enchantments?.length ? [name] : [] : spec[key] ? [name] : []);
  return lossWarnings({looks: losses.looks, effects: [...losses.effects, ...effects]});
}

/** Reads a stack with its components. `kept` are the keys of an old tag that have no component. */
export type EquipmentReader = (stack: NbtTag) => (SavedSpec & {kept?: readonly string[]}) | string | undefined;

const at = (tag: NbtTag | undefined, key: string) => tag?.type === "compound" ? tag.value.get(key) : undefined;
const listOf = (tag: NbtTag | undefined) => tag?.type === "list" ? tag.value : [];

/**
 * Equipment shared by summon and saved-entity placement. `equipment` is the 1.21.5+ compound; saved entities from
 * older worlds pass the fixed-length ArmorItems / HandItems lists instead. Item IDs stay Java IDs. Without `read`, only
 * the ID, the count and the damage are kept.
 */
export function javaEquipment(modern: NbtTag | undefined, armor: NbtTag | undefined, hands: NbtTag | undefined, read?: EquipmentReader): {items: EquipmentItem[]; issues: InitialStateIssue<EquipmentReason>[]} {
  const armorItems = listOf(armor), handItems = listOf(hands);
  const slots: [string, NbtTag | undefined][] = [
    ["Head", at(modern, "head") ?? armorItems[3]], ["Chest", at(modern, "chest") ?? armorItems[2]],
    ["Legs", at(modern, "legs") ?? armorItems[1]], ["Feet", at(modern, "feet") ?? armorItems[0]],
    ["Mainhand", at(modern, "mainhand") ?? handItems[0]], ["Offhand", at(modern, "offhand") ?? handItems[1]],
    ["Body", at(modern, "body")], ["Saddle", at(modern, "saddle")],
  ];
  const items: EquipmentItem[] = [];
  const issues: InitialStateIssue<EquipmentReason>[] = [];
  for (const [slot, stack] of slots) {
    const idTag = at(stack, "id");
    const raw = idTag?.type === "string" ? idTag.value : undefined;
    const id = raw && !raw.includes(":") ? `minecraft:${raw}` : raw;
    const countTag = at(stack, "count") ?? at(stack, "Count");
    const count = countTag === undefined ? 1 : typeof countTag.value === "number" ? countTag.value : NaN;
    if (!id || id === "minecraft:air" || count <= 0) continue;
    const field = `equipment.${slot}`;
    if (!/^minecraft:[a-z0-9_]+$/.test(id) || !Number.isSafeInteger(count) || slot === "Body" || slot === "Saddle") {
      issues.push({field, reason: equipmentReasons.slotOrCount(id)});
      continue;
    }
    const components = at(stack, "components");
    const damageTag = at(components, "minecraft:damage");
    const damage = typeof damageTag?.value === "number" && Number.isFinite(damageTag.value) ? damageTag.value : undefined;
    if ((components?.type === "compound" && [...components.value.keys()].some(key => key !== "minecraft:damage")) || at(stack, "tag")) {
      const whole = read?.(stack!);
      // Bedrock writes the text of a book only once, on a stack of its own.
      if (!whole || typeof whole === "string" || whole.spec.book) issues.push({field, reason: equipmentReasons.extraData(id)});
      else {
        for (const name of [...whole.rejected, ...whole.kept ?? []]) issues.push({field, reason: equipmentReasons.component(id, name)});
        for (const loss of specLosses(whole)) issues.push({field, reason: equipmentReasons.loss(loss), approximation: true});
        const {id: type, amount, damage: worn, ...rest} = whole.spec;
        items.push({slot, type, count: amount, ...(worn && {damage: worn}), ...(Object.keys(rest).length && {stack: storeSpec(whole.spec)})});
        continue;
      }
    }
    items.push({slot, type: id, count, ...(damage === undefined ? {} : {damage})});
  }
  return {items, issues};
}
