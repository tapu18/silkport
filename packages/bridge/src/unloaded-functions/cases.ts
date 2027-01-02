import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Which functions Java 26.4 does not load for what their lines name: loot tables whose parts use what the command lacks,
// and resources that no pack defines (#2191). Each case is one function `t:<case>` that counts its run, then runs its lines.

const looting = "minecraft:looting";
const bonus = { type: "minecraft:apply_bonus", enchantment: "minecraft:fortune", formula: "minecraft:ore_drops" };
const increase = { type: "minecraft:enchanted_count_increase", enchantment: looting, count: 5 };
const matchTool = { type: "minecraft:match_tool", predicate: { items: "minecraft:stick" } };
const entityCheck = (entity: string) => ({ type: "minecraft:entity_properties", entity, predicate: {} });
const reward = (rest: object = {}) => ({ type: "minecraft:item", name: "minecraft:coal", ...rest });
const table = (entry: object, pool: object = {}, rest: object = {}) => ({ ...rest, pools: [{ rolls: 1, entries: [entry], ...pool }] });
const modified = (...modifier: object[]) => table(reward({ modifier }));
const when = (condition: object) => table(reward({ condition }));
const entityContexts = ["this", "attacker", "direct_attacker", "attacking_player", "target_entity", "interacting_entity"];
const perEntity = (name: string, make: (entity: string) => object): Record<string, object> => Object.fromEntries(entityContexts.map(entity => [`${name}_${entity}`, make(entity)]));

/** Each is run by `loot replace block … loot t:<case>`. */
export const lootTables: Record<string, object> = {
  plain: modified({ type: "minecraft:set_count", count: 2 }),
  apply_bonus: modified(bonus),
  enchanted_count_increase: modified(increase),
  explosion_decay: modified({ type: "minecraft:explosion_decay" }),
  ...perEntity("set_name", entity => modified({ type: "minecraft:set_name", entity, name: "x" })),
  set_name_without_entity: modified({ type: "minecraft:set_name", name: "x" }),
  ...perEntity("set_lore", entity => modified({ type: "minecraft:set_lore", entity, mode: "append", lore: ["x"] })),
  ...perEntity("fill_player_head", entity => modified({ type: "minecraft:fill_player_head", entity })),
  copy_name_this: modified({ type: "minecraft:copy_name", source: "this" }),
  copy_name_attacker: modified({ type: "minecraft:copy_name", source: "attacker" }),
  copy_name_block: modified({ type: "minecraft:copy_name", source: "block_entity" }),
  copy_data_this: modified({ type: "minecraft:copy_custom_data", source: "this", ops: [{ source: "Tags", target: "a", op: "replace" }] }),
  copy_data_attacker: modified({ type: "minecraft:copy_custom_data", source: "attacker", ops: [{ source: "Tags", target: "a", op: "replace" }] }),
  copy_state: modified({ type: "minecraft:copy_state", block: "minecraft:chest", properties: ["facing"] }),
  copy_components_tool: modified({ type: "minecraft:copy_components", source: "tool" }),
  count_score_this: modified({ type: "minecraft:set_count", count: { type: "minecraft:score", target: "this", score: "ran" } }),
  count_score_attacker: modified({ type: "minecraft:set_count", count: { type: "minecraft:score", target: "attacker", score: "ran" } }),
  furnace_smelt: modified({ type: "minecraft:furnace_smelt" }),
  sequence_bonus: modified({ type: "minecraft:sequence", functions: [bonus] }),
  modifier_reference: table(reward({ modifier: "t:bonus" })),
  conditioned_bonus: modified({ ...bonus, condition: { type: "minecraft:random_chance", chance: 0 } }),
  modifier_condition: modified({ type: "minecraft:set_count", count: 2, condition: matchTool }),
  match_tool: when(matchTool),
  killed_by_player: when({ type: "minecraft:killed_by_player" }),
  survives_explosion: when({ type: "minecraft:survives_explosion" }),
  enchanted_chance: when({ type: "minecraft:random_chance_with_enchanted_bonus", enchantment: looting, unenchanted_chance: 1, enchanted_chance: 1 }),
  table_bonus: when({ type: "minecraft:table_bonus", enchantment: "minecraft:fortune", chances: [1, 1] }),
  damage_source: when({ type: "minecraft:damage_source_properties", predicate: {} }),
  location_check: when({ type: "minecraft:location_check", predicate: {} }),
  ...perEntity("entity_properties", entity => when(entityCheck(entity))),
  entity_scores_attacker: when({ type: "minecraft:entity_scores", entity: "attacker", scores: {} }),
  inverted_tool: when({ type: "minecraft:inverted", term: matchTool }),
  nested_tool: when({ type: "minecraft:any_of", terms: [{ type: "minecraft:all_of", terms: [] }, matchTool] }),
  condition_reference: table(reward({ condition: "t:tool" })),
  nested_table: table({ type: "minecraft:loot_table", value: "t:apply_bonus" }),
  nested_plain: table({ type: "minecraft:loot_table", value: "t:plain" }),
  nested_twice: table({ type: "minecraft:loot_table", value: "t:nested_table" }),
  nested_inline: table({ type: "minecraft:loot_table", value: modified(bonus) }),
  in_alternatives: table({ type: "minecraft:alternatives", children: [reward(), reward({ modifier: bonus })] }),
  pool_modifier: table(reward(), { modifier: bonus }),
  pool_condition: table(reward(), { condition: matchTool }),
  table_modifier: table(reward(), {}, { modifier: bonus }),
  typed_block: { ...modified(bonus), type: "minecraft:block" },
  typed_entity: { ...modified(increase), type: "minecraft:entity" },
  typed_plain_block: { ...table(reward()), type: "minecraft:block" },
};

const replace = (id: string) => `loot replace block 10 -59 8 container.0 loot ${id}`;
/** Other lines, run as they are. */
export const lines: Record<string, string[]> = {
  loot_give: ["loot give @s loot t:apply_bonus"],
  loot_spawn: ["loot spawn 12 -59 8 loot t:apply_bonus"],
  loot_insert: ["loot insert 10 -59 8 loot t:apply_bonus"],
  loot_replace_entity: ["loot replace entity @s weapon.mainhand loot t:apply_bonus"],
  loot_execute: [`execute if score #never ran matches 99 run ${replace("t:apply_bonus")}`],
  loot_return: [`return run ${replace("t:apply_bonus")}`],
  loot_fish: ["loot replace block 10 -59 8 container.0 fish t:apply_bonus 10 -59 8"],
  loot_inline: [replace('{pools:[{rolls:1,entries:[{type:"minecraft:item",name:"minecraft:coal",modifier:{type:"minecraft:apply_bonus",enchantment:"minecraft:fortune",formula:"minecraft:ore_drops"}}]}]}')],
  loot_missing: [replace("t:nowhere")],
  loot_vanilla_chest: [replace("minecraft:chests/simple_dungeon")],
  loot_vanilla_block: [replace("minecraft:blocks/coal_ore")],
  loot_vanilla_entity: [replace("minecraft:entities/zombie")],
  item_modify: ["item modify block 10 -59 8 container.0 t:bonus"],
  item_modify_missing: ["item modify block 10 -59 8 container.0 t:nowhere"],
  predicate_tool: ["execute if predicate t:tool run say a"],
  predicate_missing: ["execute if predicate t:nowhere run say a"],
  block_table: ['setblock 14 -59 8 chest{LootTable:"t:apply_bonus"}'],
  block_table_data: ['data modify block 10 -59 8 LootTable set value "t:apply_bonus"'],
  function_missing: ["function t:nowhere"],
  function_unloaded: ["function t:apply_bonus"],
  recipe_known: ["recipe give @a t:known"],
  recipe_missing: ["recipe give @a t:nowhere"],
  recipe_take_missing: ["recipe take @a t:nowhere"],
  recipe_vanilla: ["recipe give @a minecraft:stick"],
  recipe_vanilla_missing: ["recipe give @a minecraft:nowhere"],
  recipe_execute_missing: ["execute if score #never ran matches 99 run recipe give @a t:nowhere"],
  recipe_all: ["recipe give @a *"],
  advancement_known: ["advancement grant @a only t:known"],
  advancement_missing: ["advancement grant @a only t:nowhere"],
  advancement_revoke_missing: ["advancement revoke @a only t:nowhere"],
  effect_tag: ["effect give @e[tag=target] #t:pair 30 1"],
  effect_tag_missing: ["effect give @e[tag=target] #t:nowhere 30 1"],
  // Ranges: Java reads `range_valid` and `range_rotation_swapped` only (#1656).
  range_valid: ["execute if score #never ran matches 2..5"],
  range_over: ["execute if score #never ran matches 2147483648"],
  range_to_over: ["execute if score #never ran matches ..2147483648"],
  range_from_under: ["execute if score #never ran matches -2147483649.."],
  range_swapped: ["execute if score #never ran matches 5..2"],
  range_scores_swapped: ["execute if entity @e[scores={ran=5..2}]"],
  range_distance_swapped: ["execute if entity @e[distance=5..2]"],
  range_rotation_swapped: ["execute if entity @e[y_rotation=170..-170]"],
  bossbar_missing: ["bossbar set t:nowhere value 1"],
};

/** Calls of functions with macro lines. Each counts its run first. */
export const macros: Record<string, { lines: string[]; values: string }> = {
  macro_loot: { lines: ["$loot replace block 10 -59 8 container.0 loot t:$(id)"], values: '{id:"plain"}' },
  macro_loot_bonus: { lines: ["$loot replace block 10 -59 8 container.0 loot t:$(id)"], values: '{id:"apply_bonus"}' },
  macro_loot_fixed: { lines: ["$loot replace block $(x) -59 8 container.0 loot t:apply_bonus"], values: "{x:10}" },
  macro_recipe: { lines: ["$recipe give @a t:$(id)"], values: '{id:"known"}' },
  macro_recipe_missing: { lines: ["$recipe give @a t:$(id)"], values: '{id:"nowhere"}' },
  macro_recipe_fixed: { lines: ["$recipe $(what) @a t:nowhere"], values: '{what:"give"}' },
  // Arguments without holes that Java cannot read: the function loads, and no call runs (#1656).
  macro_range_valid: { lines: ["$execute if score #never ran matches 2..5 run say $(x)"], values: "{x:1}" },
  macro_range_swapped: { lines: ["$execute if score #never ran matches 5..2 run say $(x)"], values: "{x:1}" },
  macro_range_over: { lines: ["$execute if entity @e[scores={ran=2147483648..}] run say $(x)"], values: "{x:1}" },
  macro_text_color: { lines: ['$execute if score $(x) ran matches 1 run tellraw @a {text:"a",color:"nocolor"}'], values: "{x:1}" },
};

const write = (file: string, content: string | object) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
};

/** The functions under their IDs. */
export const functions: Record<string, string[]> = Object.fromEntries([
  ...Object.keys(lootTables).map((id): [string, string[]] => [id, [replace(`t:${id}`)]]),
  ...Object.entries(lines),
  ...Object.entries(macros).map(([id, { lines }]): [string, string[]] => [id, lines]),
].map(([id, own]) => [id, [`scoreboard players add ${id} ran 1`, ...own as string[]]]));

export function writeUnloadedPack(pack: string): void {
  const data = join(pack, "data/t");
  write(join(pack, "pack.mcmeta"), { pack: { description: "", min_format: 101, max_format: 999 } });
  for (const [id, definition] of Object.entries(lootTables)) write(join(data, `loot_table/${id}.json`), definition);
  for (const [id, own] of Object.entries(functions)) write(join(data, `function/${id}.mcfunction`), own.join("\n") + "\n");
  write(join(data, "item_modifier/bonus.json"), bonus);
  write(join(data, "predicate/tool.json"), matchTool);
  write(join(data, "recipe/known.json"), { type: "minecraft:crafting_shapeless", ingredients: ["minecraft:gold_block", "minecraft:flint"], result: { id: "minecraft:clock" } });
  write(join(data, "advancement/known.json"), { criteria: { never: { trigger: "minecraft:impossible" } } });
  write(join(data, "tags/mob_effect/pair.json"), { values: ["minecraft:speed", "minecraft:strength"] });
  // A tag with a function that is not loaded.
  write(join(data, "tags/function/with_unloaded.json"), { values: ["t:plain", "t:apply_bonus"] });
}
