import { defaultBase } from "../features/attribute/value.ts";
import { nbt, type NbtTag } from "../nbt/nbt.ts";
import { normalizeSummoned } from "./normalize-1-21.ts";
import type { CommandNormalization } from "./normalize-command.ts";
import type { CommandIR } from "./parser.ts";
import { nbtList } from "./snbt.ts";

// The attributes of a summon at the boundaries after 1.21 (#1206). Measured in poc/attribute-nbt.

const oldPrefix = /^(?:minecraft:)?(?:generic|player|zombie)\./;

/** The list with the attribute IDs of 1.21.2. Before it every ID had a prefix, and the game does not know others. */
export function unprefixAttributeList(list: NbtTag): NbtTag {
  return list.type !== "list" ? list : nbtList(list.value.flatMap(entry => {
    const id = entry.type === "compound" ? entry.value.get("id") : undefined;
    if (entry.type !== "compound" || id?.type !== "string" || !oldPrefix.test(id.value)) return [];
    return [nbt.compound(new Map([...entry.value, ["id", nbt.string(id.value.replace(oldPrefix, "minecraft:"))]]))];
  }));
}

/** 1.21.1 → 1.21.2 */
export const normalize1_21_2SummonedAttributes = (ir: CommandIR): CommandNormalization => normalizeSummoned(ir, data => {
  const list = data.value.get("attributes");
  return list ? nbt.compound(new Map([...data.value, ["attributes", unprefixAttributeList(list)]])) : data;
});

/** 1.21.4 → 1.21.5: a summon without `Health` started with the usual health of the type. Now it starts with the maximum. */
export const normalize1_21_5SummonedHealth = (ir: CommandIR): CommandNormalization => normalizeSummoned(ir, (data, type) => {
  const list = data.value.get("attributes"), usual = defaultBase(type, "max_health");
  if (data.value.has("Health") || usual === undefined || list?.type !== "list") return data;
  const changed = list.value.some(entry => entry.type === "compound" && /^(?:minecraft:)?max_health$/.test(String(entry.value.get("id")?.value)));
  return changed ? nbt.compound(new Map([...data.value, ["Health", nbt.float(usual)]])) : data;
});
