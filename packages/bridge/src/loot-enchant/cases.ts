import { isEarlierJavaRelease } from "@je2be/core";
import type { Scenario } from "../scenario/types.ts";

// What `enchant_randomly` and `enchant_with_levels` give from a fixed random sequence (#1040).

export const versions = ["1.20.4", "1.20.6", "1.21.1", "1.21.11", "26.3", "26.4.1"] as const;
export type Version = typeof versions[number];
/** Items of one table. They fill a chest. */
export const ROLLS = 27;
export const SEED = 1040;

type Fields = Record<string, unknown>;
export interface Case { item: string; type: "enchant_randomly" | "enchant_with_levels"; fields: Fields; before?: Fields[]; since?: Version }

const at = (version: Version) => versions.indexOf(version);
const hasOptions = (version: Version) => at(version) >= at("1.21.1");

const since: Record<string, Version> = { mace: "1.21.1", copper_sword: "1.21.11", iron_spear: "1.21.11" };
const enchantable = [
  "iron_sword", "diamond_axe", "golden_pickaxe", "stone_shovel", "wooden_hoe", "bow", "crossbow", "trident", "fishing_rod", "mace", "copper_sword", "iron_spear",
  "turtle_helmet", "netherite_helmet", "leather_chestplate", "iron_leggings", "chainmail_boots", "book",
];
const others = [
  "shears", "flint_and_steel", "brush", "shield", "elytra", "carrot_on_a_stick", "warped_fungus_on_a_stick", "compass", "recovery_compass", "carved_pumpkin",
  "player_head", "stick", "leather_horse_armor", "enchanted_book",
];
const uniform = (min: number, max: number) => ({ type: "minecraft:uniform", min, max });
const one = (item: string, type: Case["type"], fields: Fields = {}, rest: Partial<Case> = {}): Case => ({ item, type, fields, ...(since[item] && { since: since[item] }), ...rest });
const treasure = { treasure: true, options: "#minecraft:on_random_loot" }, table = { treasure: false, options: "#minecraft:in_enchanting_table" };
const only = (...ids: string[]) => ({ enchantments: ids.map(id => "minecraft:" + id), options: ids.map(id => "minecraft:" + id) });
const count = { function: "set_count", count: 3 }, sharp = { function: "set_enchantments", enchantments: { "minecraft:sharpness": 2 } };

export const cases: Record<string, Case> = Object.fromEntries([
  ...[...enchantable, ...others].map((item): [string, Case] => [`random_${item}`, one(item, "enchant_randomly")]),
  ...enchantable.map((item): [string, Case] => [`table_${item}`, one(item, "enchant_with_levels", { levels: uniform(1, 40), ...table })]),
  ...[...enchantable, ...others].map((item): [string, Case] => [`treasure_${item}`, one(item, "enchant_with_levels", { levels: 30, ...treasure })]),
  ...["iron_sword", "chainmail_boots", "iron_leggings", "mace", "book"].map((item): [string, Case] => [`all_${item}`, one(item, "enchant_with_levels", { levels: 30, treasure: true })]),
  ...[0, 5, 100, 1000].map((levels): [string, Case] => [`level_${levels}`, one("diamond_sword", "enchant_with_levels", { levels, ...treasure })]),
  ["random_tag", one("iron_sword", "enchant_randomly", { options: "#minecraft:on_random_loot" }, { since: "1.21.1" })],
  ["random_list", one("iron_sword", "enchant_randomly", only("efficiency", "sharpness", "mending"))],
  ["random_unfit", one("iron_sword", "enchant_randomly", only("efficiency"))],
  ["random_any", one("iron_sword", "enchant_randomly", { ...only("efficiency", "sharpness"), only_compatible: false }, { since: "1.21.1" })],
  ["random_any_stick", one("stick", "enchant_randomly", { ...only("efficiency", "sharpness"), only_compatible: false }, { since: "1.21.1" })],
  ["random_none", one("iron_sword", "enchant_randomly", only())],
  ["table_list", one("iron_sword", "enchant_with_levels", { levels: 30, ...only("efficiency", "sharpness", "smite", "looting") }, { since: "1.21.1" })],
  // No candidate for the level.
  ["table_book_none", one("book", "enchant_with_levels", { levels: 0, ...only("mending") }, { since: "1.21.1" })],
  ["random_book_none", one("book", "enchant_randomly", only())],
  ["random_books", one("book", "enchant_randomly", {}, { before: [count, { function: "set_lore", lore: ["a"], mode: "append" }] })],
  ["table_books", one("book", "enchant_with_levels", { levels: 10, ...table }, { before: [count, { function: "set_lore", lore: ["a"], mode: "append" }] })],
  ["random_twice", one("iron_sword", "enchant_randomly", only("sharpness"), { before: [sharp] })],
  ["table_after", one("iron_sword", "enchant_with_levels", { levels: 30, ...table }, { before: [sharp] })],
  ["random_enchanted_book", one("enchanted_book", "enchant_randomly", only("sharpness"), { before: [sharp] })],
]);

export const casesOf = (version: Version): [string, Case][] => Object.entries(cases).filter(([, { since }]) => !since || at(version) >= at(since));

/** The tables of a version, in its own fields. */
export function lootTables(version: Version): Record<string, unknown> {
  const modern = !isEarlierJavaRelease(version, "26.3");
  const modifier = ({ function: type, ...rest }: Fields): Fields => {
    const fields: Fields = { ...rest };
    if (hasOptions(version)) { delete fields.enchantments; delete fields.treasure; }
    else { delete fields.options; if (type === "enchant_randomly" && !fields.enchantments) delete fields.enchantments; }
    if (type === "set_enchantments") fields.enchantments = rest.enchantments;
    return { [modern ? "type" : "function"]: `minecraft:${type as string}`, ...fields };
  };
  return Object.fromEntries(casesOf(version).map(([id, { item, type, fields, before }]) => [`probe:${id}`, {
    random_sequence: `probe:${id}`,
    pools: [{ rolls: ROLLS, entries: [{ type: "minecraft:item", name: `minecraft:${item}`, [modern ? "modifier" : "functions"]: [...before ?? [], { function: type, ...fields }].map(modifier) }] }],
  }]));
}

export function datapack(version: Version): NonNullable<Scenario["datapack"]> {
  return {
    lootTables: lootTables(version),
    functions: { "probe:run": casesOf(version).flatMap(([id]) => [
      "setblock 10 -60 10 air", "setblock 10 -60 10 chest",
      `random reset probe:${id} ${SEED} false false`,
      `loot replace block 10 -60 10 container.0 loot probe:${id}`,
      `data modify storage probe:out ${id} set from block 10 -60 10 Items`,
    ]) },
  };
}
