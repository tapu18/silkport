import type { Files } from "../datapack-json-1-20/cases.ts";
import type { Probe } from "../datapack-json-1-20/probe.ts";

/** Forms that Java 1.18.2 to 1.19.4 have and 1.20 dropped, or the other way round (#1671). They are added to the files of #1669. */
const entity = (predicate: unknown) => ({ condition: "minecraft:entity_properties", entity: "this", predicate });
const location = (predicate: unknown, more: object = {}) => ({ condition: "minecraft:location_check", predicate, ...more });
const always = { condition: "minecraft:random_chance", chance: 1 }, never = { condition: "minecraft:random_chance", chance: 0 };

/** Evaluated as the zombie of #1669. */
const predicates: Files = {
  all_of: { condition: "minecraft:all_of", terms: [always, never] },
  any_of_first: { condition: "minecraft:any_of", terms: [always, never] },
  alternative_false: { condition: "minecraft:alternative", terms: [never, never] },
  alternative_empty: { condition: "minecraft:alternative", terms: [] },
  alternative_object: { condition: "minecraft:alternative", terms: always },
  // Fields that 1.19 moved into `type_specific`.
  old_player: entity({ player: { gamemode: "survival" } }),
  old_lightning_bolt: entity({ lightning_bolt: { blocks_set_on_fire: 0 } }),
  old_fishing_hook: entity({ fishing_hook: { in_open_water: true } }),
  old_cat: entity({ catType: "minecraft:tabby" }),
  type_specific_lightning: entity({ type_specific: { type: "lightning" } }),
  type_specific_frog: entity({ type_specific: { type: "frog", variant: "minecraft:cold" } }),
  type_specific_boat: entity({ type_specific: { type: "boat", variant: "oak" } }),
  type_specific_fox: entity({ type_specific: { type: "fox", variant: "red" } }),
  // 1.19 renamed `feature` of a location to `structure`.
  location_feature: location({ feature: "minecraft:village_plains" }),
  location_feature_unknown: location({ feature: "minecraft:not_a_structure" }),
  location_structure: location({ structure: "minecraft:village_plains" }),
  location_tag_carpets: location({ block: { tag: "minecraft:carpets" } }),
  location_tag_wool_carpets: location({ block: { tag: "minecraft:wool_carpets" } }),
  location_tag_replaceable_plants: location({ block: { tag: "minecraft:replaceable_plants" } }),
  location_tag_replaceable: location({ block: { tag: "minecraft:replaceable" } }),
};

const item = (name: string, functions?: unknown[]) => ({ type: "minecraft:item", name, ...(functions && { functions }) });
const table = (...entries: unknown[]) => ({ pools: [{ rolls: 1, entries }] });
const damage = (predicate: unknown) => ({ pools: [{ rolls: 1, entries: [item("minecraft:stone")], conditions: [{ condition: "minecraft:damage_source_properties", predicate }] }] });
/** The drops of a pig that `loot … kill` asks for. */
export const damageTables: Files = {
  control: damage({}),
  is_projectile: damage({ is_projectile: true }), is_projectile_false: damage({ is_projectile: false }),
  is_explosion: damage({ is_explosion: true }), is_fire: damage({ is_fire: true }), is_lightning: damage({ is_lightning: true }),
  is_magic: damage({ is_magic: true }), is_magic_false: damage({ is_magic: false }),
  bypasses_armor: damage({ bypasses_armor: true }), bypasses_armor_false: damage({ bypasses_armor: false }),
  bypasses_invulnerability: damage({ bypasses_invulnerability: true }), bypasses_magic: damage({ bypasses_magic: true }),
  tag_true: damage({ tags: [{ id: "minecraft:is_projectile", expected: true }] }), tag_false: damage({ tags: [{ id: "minecraft:is_projectile", expected: false }] }),
  tag_missing: damage({ tags: [{ id: "probe:absent", expected: true }] }), tag_no_expected: damage({ tags: [{ id: "minecraft:is_projectile" }] }),
  unknown_field: damage({ is_nothing: true }),
};

const lootTables: Files = {
  type_archaeology: { type: "minecraft:archaeology", ...table(item("minecraft:stone")) },
  pottery_shard: table(item("minecraft:pottery_shard_archer")),
  pottery_sherd: table(item("minecraft:archer_pottery_sherd")),
  alternative_condition: { pools: [{ rolls: 1, entries: [item("minecraft:stone")], conditions: [{ condition: "minecraft:alternative", terms: [never, always] }] }] },
  set_count_conditions_alternative: table(item("minecraft:stone", [{ function: "minecraft:set_count", count: 5, conditions: [{ condition: "minecraft:alternative", terms: [always] }] }])),
  // Not `expand`, which picks one at random.
  tag_carpets: table({ type: "minecraft:tag", name: "minecraft:carpets", expand: false }),
};

const stone = { item: "minecraft:stone" }, dirt = { item: "minecraft:dirt" };
const recipes: Files = {
  smithing_old_result_string: { type: "minecraft:smithing", base: stone, addition: stone, result: "minecraft:dirt" },
  smithing_old_choices: { type: "minecraft:smithing", base: [stone, dirt], addition: stone, result: dirt },
  smithing_transform_no_template: { type: "minecraft:smithing_transform", base: stone, addition: stone, result: dirt },
  smithing_trim: { type: "minecraft:smithing_trim", template: stone, base: stone, addition: stone },
  special_book: { type: "minecraft:crafting_special_bookcloning" },
  smelting_category: { type: "minecraft:smelting", category: "blocks", ingredient: stone, result: "minecraft:dirt" },
  smelting_category_unknown: { type: "minecraft:smelting", category: "misc_things", ingredient: stone, result: "minecraft:dirt" },
  pottery_shard: { type: "minecraft:crafting_shapeless", ingredients: [{ item: "minecraft:pottery_shard_archer" }], result: dirt },
  tag_carpets: { type: "minecraft:crafting_shapeless", ingredients: [{ tag: "minecraft:carpets" }], result: dirt },
};

const criterion = (trigger: string, conditions: unknown) => ({ criteria: { a: { trigger: `minecraft:${trigger}`, conditions } } });
const grass = { blocks: ["minecraft:grass_block"] }, held = { items: ["minecraft:stick"] };
const advancements: Files = {
  placed_block_old: criterion("placed_block", { block: "minecraft:dirt", item: { items: ["minecraft:dirt"] }, location: { position: { y: { min: 0 } } } }),
  placed_block_old_state: criterion("placed_block", { block: "minecraft:oak_log", state: { axis: "y" } }),
  placed_block_old_state_unknown: criterion("placed_block", { block: "minecraft:oak_log", state: { not_a_property: "y" } }),
  placed_block_old_block_unknown: criterion("placed_block", { block: "minecraft:not_a_block" }),
  placed_block_new: criterion("placed_block", { location: [{ condition: "minecraft:block_state_property", block: "minecraft:dirt" }] }),
  used_on_block_old: criterion("item_used_on_block", { location: { block: grass }, item: held }),
  used_on_block_old_location: criterion("item_used_on_block", { location: { block: grass } }),
  used_on_block_old_item: criterion("item_used_on_block", { item: held }),
  used_on_block_new: criterion("item_used_on_block", { location: [location({ block: grass }), { condition: "minecraft:match_tool", predicate: held }] }),
  allay_old: criterion("allay_drop_item_on_block", { location: { block: grass }, item: held }),
  allay_new: criterion("allay_drop_item_on_block", { location: [location({ block: grass })] }),
  location_position: criterion("location", { location: { position: { y: { min: 0 } } } }),
  location_position_invalid: criterion("location", { location: { position: 5 } }),
  slept_location: criterion("slept_in_bed", { location: { position: { y: { min: 0 } } } }),
  hurt_projectile: criterion("player_hurt_entity", { damage: { type: { is_projectile: true, direct_entity: { type: "minecraft:arrow" } } } }),
  hurt_projectile_invalid: criterion("player_hurt_entity", { damage: { type: { is_projectile: 5 } } }),
  hurt_tags: criterion("player_hurt_entity", { damage: { type: { tags: [{ id: "minecraft:is_projectile", expected: true }] } } }),
  killed_blow: criterion("player_killed_entity", { killing_blow: { is_projectile: true } }),
  cat_old: criterion("tame_animal", { entity: { type: "minecraft:cat", catType: "minecraft:tabby" } }),
  cat_new: criterion("tame_animal", { entity: { type_specific: { type: "cat", variant: "minecraft:tabby" } } }),
  item_delivered: criterion("thrown_item_picked_up_by_player", {}),
  avoid_vibration: criterion("avoid_vibration", {}),
  sculk_catalyst: criterion("kill_mob_near_sculk_catalyst", {}),
  recipe_crafted: criterion("recipe_crafted", { recipe_id: "minecraft:stick" }),
  icon_pottery: { criteria: { a: { trigger: "minecraft:impossible" } }, display: { icon: { item: "minecraft:pottery_shard_archer" }, title: "t", description: "d" } },
};

const blockTags: Files = {
  carpets: { values: ["minecraft:farmland", "#minecraft:carpets"] },
  wool_carpets: { values: ["minecraft:farmland", "#minecraft:wool_carpets"] },
  replaceable_plants: { values: ["minecraft:farmland", "#minecraft:replaceable_plants"] },
  replaceable: { values: ["minecraft:farmland", "#minecraft:replaceable"] },
  overworld_natural_logs: { values: ["minecraft:farmland", "#minecraft:overworld_natural_logs"] },
};

const pack = { description: "probe", pack_format: 9 };

/** The new files only. The test reads `loot_tables/damage/*` itself. */
export const probe1_19: Probe = {
  files: {
    predicates, loot_tables: { ...lootTables, ...Object.fromEntries(Object.entries(damageTables).map(([id, value]) => [`damage/${id}`, value])) },
    recipes, advancements, "tags/blocks": blockTags,
  },
  // The second pack hides the first one's files where `filter` is known.
  overlays: { filtered: { pack }, zz_filter: { pack, filter: { block: [{ namespace: "filtered" }] } } },
  reload: {},
};
