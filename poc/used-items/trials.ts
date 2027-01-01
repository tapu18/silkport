// The actions tried with every item, shared by the Java record and the BDS probe (#2054).
export const at = [8, -60, 8] as const;
/** The ceiling of `on_ceiling`. */
export const above = [8, -58, 8] as const;

/**
 * `air` uses the item without a block in reach. `on` clicks `block`, on top unless `face` says otherwise. `liquid` clicks the
 * surface of a liquid, which a Java client sends as a use in the air. `hold` keeps using to the end, `release` lets go early.
 */
export interface Trial {
  act: "none" | "air" | "on" | "liquid" | "dig" | "command" | "attack" | "hold" | "release" | "entity";
  items?: readonly string[];
  block?: string;
  face?: "up" | "north" | "down";
  creative?: true;
  /** A click that the block passes on: a client then uses the item in the air as well. */
  pass?: true;
  hungry?: true;
  /** The damage of the item before the action. */
  worn?: number;
  /** For `command`: what the server runs. MOB and BOT stand for the mob and the player. */
  command?: string;
  /** How far down the player looks, instead of straight up. */
  look?: number;
  /** Use it again 12 ticks later. */
  twice?: true;
  /** Let go after this many ticks instead of 12. */
  early?: number;
  mob?: string;
  /** What the test does besides: another item in the inventory, or a hit that the player takes at the end. */
  arrow?: true;
  text?: true;
  hit?: number;
  /** Whether the shot of a loaded crossbow is left out. */
  loadOnly?: true;
}
const dig = (block: string): Trial => ({act: "dig", block});
const on = (block: string, items?: readonly string[], rest: Partial<Trial> = {}): Trial => ({act: "on", block, ...(items && {items}), ...rest});
const liquid = (block: string, items?: readonly string[]): Trial => ({act: "liquid", block, ...(items && {items})});

/** Tried with every item. */
export const general: Record<string, Trial> = {
  air: {act: "air"},
  on_stone: on("stone"),
  on_grass: on("grass_block"),
  dig_stone: dig("stone"),
  dig_torch: dig("torch"),
  attack: {act: "attack"},
};
/** Tried in order with the block items that no click above has counted. */
export const places: Record<string, Trial> = {
  on_side: on("stone", undefined, {face: "north"}),
  on_ceiling: on("stone", undefined, {face: "down"}),
  on_farmland: on("farmland"),
  on_soul_sand: on("soul_sand"),
  on_jungle_log: on("jungle_log", undefined, {face: "north"}),
  on_end_stone: on("end_stone"),
  on_water: liquid("water"),
};

const airborne = ["egg", "snowball", "experience_bottle", "splash_potion", "carrot_on_a_stick", "iron_chestplate", "elytra", "map", "written_book"];

/** Tried with the items that the action is about. `items` are all item IDs, `consumables` those with the component. */
export function special(items: readonly string[], consumables: readonly string[]): Record<string, Trial> {
  const ending = (pattern: RegExp) => items.filter(id => pattern.test(id));
  /** One of each kind of tool and weapon, and some blocks. */
  const sample = ["iron_pickaxe", "iron_axe", "iron_sword", "iron_shovel", "iron_hoe", "shears", "mace", "trident", "stick", "stone", "torch", "oak_sign", "redstone", "wheat_seeds"];
  const axes = ending(/_axe$/), shovels = ending(/_shovel$/), hoes = ending(/_hoe$/), discs = ending(/^music_disc/), minecarts = ending(/minecart$/);
  return {
    damage: {act: "command", items: ["iron_sword"], command: "damage MOB 1 player_attack by BOT"},
    attack_break: {act: "attack", items: ["iron_sword"], worn: 249},
    dig_creative: {...dig("stone"), items: sample, creative: true},
    attack_creative: {act: "attack", items: sample, creative: true},
    on_stone_creative: on("stone", sample, {creative: true}),
    again: {act: "air", items: [...airborne, "spyglass", "goat_horn", "ender_pearl", "wind_charge"], twice: true},
    /** Thrown to the ground, where the hook stays until the second use. */
    reel: {act: "air", items: ["fishing_rod"], twice: true, look: 20},
    eat: {act: "hold", items: consumables},
    eat_creative: {act: "hold", items: consumables, creative: true},
    eat_stopped: {act: "release", items: consumables},
    shoot: {act: "release", items: ["bow", "crossbow", "trident"], arrow: true},
    shoot_nothing: {act: "release", items: ["bow", "crossbow"]},
    shoot_early: {act: "release", items: ["bow"], arrow: true, early: 0},
    throw_early: {act: "release", items: ["trident"], early: 4},
    load: {act: "release", items: ["crossbow"], arrow: true, loadOnly: true},
    brush: {act: "release", items: ["brush"]},
    totem: {act: "none", items: ["totem_of_undying"], hit: 1000},
    block: {act: "hold", items: ["shield"], hit: 4},
    strip: on("oak_log", axes),
    scrape: on("exposed_copper", [...axes, "honeycomb"]),
    path: on("grass_block", shovels),
    douse: on("campfire[lit=true]", shovels),
    till: on("dirt", hoes),
    carve: on("pumpkin", ["shears"]),
    ignite: on("stone", ["flint_and_steel", "fire_charge"]),
    ignite_tnt: on("tnt", ["flint_and_steel", "fire_charge"]),
    light: on("campfire[lit=false]", ["flint_and_steel", "fire_charge"]),
    light_candle: on("candle[lit=false]", ["flint_and_steel", "fire_charge"]),
    grow: on("wheat", ["bone_meal"]),
    grow_nothing: on("stone", ["bone_meal"]),
    rail: on("rail", minecarts),
    obsidian: on("obsidian", ["end_crystal"]),
    frame: on("end_portal_frame", ["ender_eye"]),
    jukebox: on("jukebox", discs),
    lodestone: on("lodestone", ["compass"]),
    anchor: on("respawn_anchor", ["glowstone"]),
    composter: on("composter", ["wheat_seeds", "apple", "oak_leaves", "stone"]),
    cauldron: on("water_cauldron[level=3]", ["bucket", "glass_bottle"]),
    cauldron_fill: on("cauldron", ["water_bucket", "lava_bucket", "powder_snow_bucket", "potion"]),
    sign: on("oak_sign", ["red_dye", "glow_ink_sac", "honeycomb"], {text: true}),
    lectern: on("lectern", ["written_book", "writable_book"]),
    bookshelf: on("chiseled_bookshelf[facing=north]", ["book", "written_book"], {face: "north"}),
    pot: on("flower_pot", ["dandelion", "oak_sapling", "stone"]),
    decorated_pot: on("decorated_pot", ["stone", "egg"]),
    cook: on("campfire[lit=true]", ["beef", "potato"]),
    cake: on("cake", ["candle", "stone"]),
    slab: on("oak_slab[type=bottom]", ["oak_slab"]),
    snow: on("snow[layers=1]", ["snow", "stone"]),
    replace: on("short_grass", ["stone"]),
    chest: on("chest", ["stone", "stick", "egg", "snowball", "iron_sword"]),
    crafting_table: on("crafting_table", ["stone", "egg"]),
    door: on("oak_door[half=lower]", ["stone", "egg"], {face: "north"}),
    lever: on("lever[face=floor]", ["stone", "egg", "carrot_on_a_stick"]),
    egg_block: on("stone", ["egg", "snowball", "ender_pearl", "carrot_on_a_stick", "iron_chestplate"], {pass: true}),
    scoop: liquid("water", ["bucket", "glass_bottle"]),
    scoop_lava: liquid("lava", ["bucket"]),
    pour: on("stone", ending(/bucket$/), {pass: true}),
    hive: on("beehive[honey_level=5]", ["shears", "glass_bottle"]),
    shelf: on("oak_shelf[facing=north]", ["stone", "egg"], {face: "north"}),
    spawner: on("spawner", ["pig_spawn_egg"]),
    mud: on("dirt", ["potion"]),
    plant_food: on("stone", ["carrot", "potato", "sweet_berries", "glow_berries", "apple"], {hungry: true}),
    beds: on("grass_block", ["straw_bed"]),
    boats: liquid("water", ending(/_(boat|raft)$/)),
    boats_ground: on("stone", ending(/_(boat|raft)$/), {pass: true}),
    on_liquid: liquid("water", ["pig_spawn_egg", "lily_pad", "frogspawn"]),
    name: {act: "entity", items: ["name_tag"], mob: "pig"},
    shear: {act: "entity", items: ["shears"], mob: "sheep"},
    dye: {act: "entity", items: ["red_dye"], mob: "sheep"},
    feed: {act: "entity", items: ["wheat"], mob: "cow"},
    milk: {act: "entity", items: ["bucket"], mob: "cow"},
    leash: {act: "entity", items: ["lead"], mob: "cow"},
    saddle: {act: "entity", items: ["saddle"], mob: "pig"},
    baby: {act: "entity", items: ["cow_spawn_egg"], mob: "cow"},
    stand: {act: "entity", items: ["iron_helmet"], mob: "armor_stand"},
  };
}
