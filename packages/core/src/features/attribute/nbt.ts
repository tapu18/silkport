import type { NbtTag } from "../../nbt/nbt.ts";
import { JAVA_SPAWN_BASES } from "./java-attributes.ts";
import { attributeLoss } from "./loss.ts";
import { attributeId, attributeOperations, defaultBase, spawnBase, type AttributeId, type AttributeModifier, type AttributeRecord, type EntityAttributes } from "./value.ts";

// `attributes` of a summon and of a saved entity (#1206), in the form of Java 26.3. How Java reads it was measured in
// poc/attribute-nbt: docs/findings/05-コマンドの意味の違い/1206-attribute-nbt.md.

/** Modifiers that the game puts back from the entity's state. The host counts them, or Bedrock has its own. */
const stateModifier = /^minecraft:(?:effect\.|armor\.|enchantment\.|creative_mode_|base_attack_|(?:baby|sprinting|attacking|covered|powder_snow|suffocating|drinking|evil)$)/;
/** Modifiers that Java draws for a mob that spawns by itself. They stay, because `attribute … get` counts them. */
const drawnModifier = /^minecraft:(?:random_spawn_bonus|zombie_random_spawn_bonus|leader_zombie_bonus|reinforcement_calle[re]_charge)$/;
/** The bases Java draws for its own mobs of the attributes that Bedrock does not show. */
const drawnBases: Partial<Record<AttributeId, readonly [number, number]>> = {spawn_reinforcements: [0, 0.1], jump_strength: [0.4, 1]};

const namespaced = (id: string) => id.includes(":") ? id : `minecraft:${id}`;
const field = (tag: NbtTag, key: string) => tag.type === "compound" ? tag.value.get(key) : undefined;
const number = (tag: NbtTag | undefined) => typeof tag?.value === "number" ? tag.value : typeof tag?.value === "bigint" ? Number(tag.value) : undefined;
const elements = (tag: NbtTag | undefined): readonly NbtTag[] => tag?.type === "list" ? tag.value : [];
/** Older versions saved some defaults as floats. */
const same = (a: number, b: number | undefined) => b !== undefined && Math.fround(a) === Math.fround(b);

function readModifier(tag: NbtTag): [string, AttributeModifier] | undefined {
  const id = field(tag, "id"), amount = number(field(tag, "amount")), named = field(tag, "operation")?.value;
  const operation = attributeOperations.find(name => name === named);
  return id?.type === "string" && amount !== undefined && operation ? [namespaced(id.value), {amount, operation}] : undefined;
}

/**
 * What `attributes` changes on an entity of a Java type, and what Bedrock does not show of it. As in Java, a missing base
 * is 0, a later entry of an attribute replaces the base and adds to the modifiers, and entries that Java cannot read or
 * the type does not have are left out. `saved`: the game may have drawn the values itself.
 */
export function readAttributeNbt(type: string, tag: NbtTag | undefined, saved = false): {attributes?: EntityAttributes; losses: string[]} {
  const read = new Map<AttributeId, {base: number; modifiers: Record<string, AttributeModifier>}>();
  for (const entry of elements(tag)) {
    const name = field(entry, "id"), id = name?.type === "string" ? attributeId(name.value) : undefined;
    if (!id || defaultBase(type, id) === undefined) continue;
    const modifiers = elements(field(entry, "modifiers")).flatMap(modifier => { const found = readModifier(modifier); return found ? [found] : []; });
    read.set(id, {base: number(field(entry, "base")) ?? 0, modifiers: {...read.get(id)?.modifiers, ...Object.fromEntries(modifiers)}});
  }
  const attributes: EntityAttributes = {}, losses = new Set<string>();
  for (const [id, {base, modifiers}] of read) {
    const natural = JAVA_SPAWN_BASES[type.replace(/^minecraft:/, "")]?.[id]?.natural;
    // Java saves many attributes that nothing changed.
    const keepsBase = typeof natural === "string" || !same(base, spawnBase(type, id));
    const kept = Object.entries(modifiers).filter(([name]) => !stateModifier.test(name));
    if (!keepsBase && !kept.length) continue;
    const record: AttributeRecord = {...(keepsBase && {base}), ...(kept.length && {modifiers: Object.fromEntries(kept)})};
    attributes[id] = record;
    const range = saved && natural === "random" ? drawnBases[id] : undefined, drawn = range && base >= range[0] && base <= range[1];
    const changes = [...(drawn || same(base, defaultBase(type, id)) ? [] : [{base}]), ...kept.flatMap(([name, modifier]) => drawnModifier.test(name) ? [] : [modifier])];
    for (const change of changes) {
      const loss = attributeLoss(id, change);
      if (loss) losses.add(loss);
    }
  }
  return {...(Object.keys(attributes).length && {attributes}), losses: [...losses]};
}
