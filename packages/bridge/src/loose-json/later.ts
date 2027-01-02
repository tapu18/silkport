import { isEarlierJavaRelease } from "@je2be/core";
import { below, flag, lootTablesFor, predicates as shared, values as sharedValues } from "./cases.ts";

/** The cases of the versions before 1.20.4, and forms that only matter where numbers are booleans or limits are strings. */
const predicates: Record<string, unknown> = {
  ...shared,
  range_string_min: below({ moisture: { min: "7" } }), range_string_max: below({ moisture: { max: "6" } }),
  range_string_beyond: below({ moisture: { min: "5", max: "9" } }),
  flag_two: flag(2), flag_half: flag(0.5),
};
export const values: Record<string, unknown> = { ...sharedValues, two: 2, half: 0.5 };
const lootTables = lootTablesFor(values);

/**
 * The cases in the form of Java 26.3, which names a condition and a function by `type` and splits `value_check` by the
 * type of the number, or with only the entity predicates of 26.2, which have one field for each type in `type_specific` (#1709).
 */
function modern(value: unknown, renames: boolean): unknown {
  if (Array.isArray(value)) return value.map(item => modern(item, renames));
  if (!value || typeof value !== "object") return value;
  const fields = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, modern(item, renames)]));
  if (fields.condition === "minecraft:entity_properties") fields.predicate = modernEntity(fields.predicate);
  if (!renames) return fields;
  const { condition, function: name, functions, range, ...rest } = fields;
  if (condition === "minecraft:value_check") return { type: "minecraft:int_value_check", test: range, ...rest };
  if (condition !== undefined || name !== undefined) return { type: condition ?? name, ...rest };
  return functions === undefined ? rest : { ...rest, modifier: functions };
}
function modernEntity(value: unknown): unknown {
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => {
    if (key !== "type_specific") return [`minecraft:${key}`, item];
    const { type, ...player } = (item ?? {}) as Record<string, unknown>;
    return ["minecraft:type_specific/player", item && player];
  }));
}

/** The cases as a data pack of that version has them. */
export function casesFor(version: string): { predicates: Record<string, unknown>; lootTables: Record<string, unknown> } {
  if (isEarlierJavaRelease(version, "26.2")) return { predicates, lootTables };
  const renames = !isEarlierJavaRelease(version, "26.3");
  // The type is in the name of the field, so it cannot be missing. In 26.3 a string as a score limit names a number
  // provider, and the server does not start without it.
  const known = Object.fromEntries(Object.entries(predicates).filter(([id]) => !/^type_(?:empty|missing)/.test(id) && !(renames && /^(?:score|check)_(?:min_)?string/.test(id))));
  return { predicates: modern(known, renames) as Record<string, unknown>, lootTables: modern(lootTables, renames) as Record<string, unknown> };
}
