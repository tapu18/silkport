import { isEarlierJavaRelease } from "../../command/java-release.ts";
import type { LootFunction, LootNumber } from "./table.ts";

// The draws of `enchant_randomly` and `enchant_with_levels`. The weights, costs and items are those of data/minecraft/enchantment in
// the server jars of Java 1.21 to 26.3. loot-enchant.data.test.ts compares the draws with Java's from the same random numbers (#1040).

/** Java's random numbers: an integer from 0 to below the bound, and a fraction from 0 to below 1. */
export interface LootDice {int(bound: number): number; float(): number}
type RandomEnchant = Extract<LootFunction, {kind: "enchantRandomly" | "enchantWithLevels"}>;

const armor = /_(helmet|chestplate|leggings|boots)$/, sword = /_sword$/, melee = /_(sword|spear)$/, sharp = /_(sword|spear|axe)$/;
const weapon = /_(sword|spear|axe)$|^mace$/, digger = /_(axe|pickaxe|shovel|hoe)$/, mining = /_(axe|pickaxe|shovel|hoe)$|^shears$/;
const head = /_helmet$/, chest = /_chestplate$/, legs = /_leggings$/, feet = /_boots$/;
const bow = /^bow$/, crossbow = /^crossbow$/, trident = /^trident$/, rod = /^fishing_rod$/, mace = /^mace$/;
const block = "carved_pumpkin|(player|creeper|zombie|dragon|piglin)_head|(wither_)?skeleton_skull";
const tools = "elytra|shield|bow|crossbow|trident|flint_and_steel|shears|brush|fishing_rod|(carrot|warped_fungus)_on_a_stick|mace";
const gear = "_(helmet|chestplate|leggings|boots|sword|spear|axe|pickaxe|shovel|hoe)$";
const durable = new RegExp(`${gear}|^(${tools})$`), vanishing = new RegExp(`${gear}|^(${tools}|compass|${block})$`);
const worn = new RegExp(`${armor.source}|^(elytra|${block})$`);

/** Weight, highest level, lowest and highest cost as [level 1, each further level], the items that can have it, and those `enchant_with_levels` gives it to. */
type Enchantment = [weight: number, maxLevel: number, min: [number, number], max: [number, number], supported: RegExp, primary?: RegExp];
const enchantments: Record<string, Enchantment> = {
  aqua_affinity: [2, 1, [1, 0], [41, 0], head],
  bane_of_arthropods: [5, 5, [5, 8], [25, 8], weapon, melee],
  binding_curse: [1, 1, [25, 0], [50, 0], worn],
  blast_protection: [2, 4, [5, 8], [13, 8], armor],
  breach: [2, 4, [15, 9], [65, 9], mace],
  channeling: [1, 1, [25, 0], [50, 0], trident],
  density: [5, 5, [5, 8], [25, 8], mace],
  depth_strider: [2, 3, [10, 10], [25, 10], feet],
  efficiency: [10, 5, [1, 10], [51, 10], mining],
  feather_falling: [5, 4, [5, 6], [11, 6], feet],
  fire_aspect: [2, 2, [10, 20], [60, 20], /_(sword|spear)$|^mace$/, melee],
  fire_protection: [5, 4, [10, 8], [18, 8], armor],
  flame: [2, 1, [20, 0], [50, 0], bow],
  fortune: [2, 3, [15, 9], [65, 9], digger],
  frost_walker: [2, 2, [10, 10], [25, 10], feet],
  impaling: [2, 5, [1, 8], [21, 8], trident],
  infinity: [1, 1, [20, 0], [50, 0], bow],
  knockback: [5, 2, [5, 20], [55, 20], melee],
  looting: [2, 3, [15, 9], [65, 9], melee],
  loyalty: [5, 3, [12, 7], [50, 0], trident],
  luck_of_the_sea: [2, 3, [15, 9], [65, 9], rod],
  lunge: [5, 3, [5, 8], [25, 8], /_spear$/],
  lure: [2, 3, [15, 9], [65, 9], rod],
  mending: [2, 1, [25, 25], [75, 25], durable],
  multishot: [2, 1, [20, 0], [50, 0], crossbow],
  piercing: [10, 4, [1, 10], [50, 0], crossbow],
  power: [10, 5, [1, 10], [16, 10], bow],
  projectile_protection: [5, 4, [3, 6], [9, 6], armor],
  protection: [10, 4, [1, 11], [12, 11], armor],
  punch: [2, 2, [12, 20], [37, 20], bow],
  quick_charge: [5, 3, [12, 20], [50, 0], crossbow],
  respiration: [2, 3, [10, 10], [40, 10], head],
  riptide: [2, 3, [17, 7], [50, 0], trident],
  sharpness: [10, 5, [1, 11], [21, 11], sharp, melee],
  silk_touch: [1, 1, [15, 0], [65, 0], digger],
  smite: [5, 5, [5, 8], [25, 8], weapon, melee],
  soul_speed: [1, 3, [10, 10], [25, 10], feet],
  sweeping_edge: [2, 3, [5, 9], [20, 9], sword],
  swift_sneak: [1, 3, [25, 25], [75, 25], legs],
  thorns: [1, 3, [10, 20], [60, 20], armor, chest],
  unbreaking: [5, 3, [5, 8], [55, 8], durable],
  vanishing_curse: [1, 1, [25, 0], [50, 0], vanishing],
  wind_burst: [2, 3, [15, 9], [65, 9], mace],
};
/** At most one of each group. */
const exclusive = [
  "protection blast_protection fire_protection projectile_protection", "frost_walker depth_strider", "infinity mending", "multishot piercing",
  "sharpness smite bane_of_arthropods impaling density breach", "fortune silk_touch", "riptide loyalty", "riptide channeling",
].map(group => group.split(" "));

const words = (text: string) => text.split(" ");
const curses = "binding_curse vanishing_curse";
const nonTreasure = words("protection fire_protection feather_falling blast_protection projectile_protection respiration aqua_affinity thorns depth_strider sharpness smite bane_of_arthropods knockback fire_aspect looting sweeping_edge efficiency silk_touch unbreaking fortune power punch flame infinity luck_of_the_sea lure loyalty impaling riptide channeling multishot quick_charge piercing density breach lunge");
/** The enchantment tags of the game in Java 1.21 to 26.3 that say where enchantments come from or which exclude each other. */
const tags: Record<string, readonly string[]> = {
  ...Object.fromEntries(words("non_treasure in_enchanting_table on_mob_spawn_equipment on_traded_equipment").map(name => [name, nonTreasure])),
  ...Object.fromEntries(words("on_random_loot tradeable").map(name => [name, [...nonTreasure, ...words(`${curses} frost_walker mending`)]])),
  curse: words(curses),
  treasure: words(`${curses} swift_sneak soul_speed frost_walker mending wind_burst`),
  double_trade_price: words(`${curses} swift_sneak soul_speed frost_walker mending wind_burst`),
  "exclusive_set/armor": exclusive[0]!, "exclusive_set/boots": exclusive[1]!, "exclusive_set/bow": exclusive[2]!, "exclusive_set/crossbow": exclusive[3]!,
  "exclusive_set/damage": exclusive[4]!, "exclusive_set/mining": exclusive[5]!, "exclusive_set/riptide": words("loyalty channeling"),
};
/** Before 1.21 the game's own order, and the two that only their own places give. */
const oldOrder = words("protection fire_protection feather_falling blast_protection projectile_protection respiration aqua_affinity thorns depth_strider frost_walker binding_curse soul_speed swift_sneak sharpness smite bane_of_arthropods knockback fire_aspect looting sweeping_edge efficiency silk_touch unbreaking fortune power punch flame infinity luck_of_the_sea lure loyalty impaling riptide channeling multishot quick_charge piercing mending vanishing_curse");
const undiscoverable = new Set(["soul_speed", "swift_sneak"]), oldTreasure = new Set(words("frost_walker binding_curse mending vanishing_curse"));

const knownIn = (version: string) => (name: string) => name !== "lunge" || !isEarlierJavaRelease(version, "1.21.11");
/** What the functions can give when they name nothing. Java before 1.21 leaves out some, and `treasure` decides on others. */
export function defaultEnchantments(version: string, treasure = true): string[] {
  if (!isEarlierJavaRelease(version, "1.21")) return Object.keys(enchantments).filter(knownIn(version));
  return oldOrder.filter(name => !undiscoverable.has(name) && (treasure || !oldTreasure.has(name)));
}
/** The enchantments, without a namespace, of an ID or a `#` tag of the game. Undefined for those of data packs. */
export function namedEnchantments(id: string, version: string): string[] | undefined {
  const [, tag, name = ""] = /^(#?)(?:minecraft:)?([^:]+)$/.exec(id) ?? [];
  // Renamed in 1.20.5.
  const current = name === "sweeping" ? "sweeping_edge" : name;
  if (tag) return Object.hasOwn(tags, name) ? tags[name]!.filter(knownIn(version)) : undefined;
  return Object.hasOwn(enchantments, current) ? [current] : undefined;
}

const plain = (id: string) => id.replace(/^minecraft:/, "");
const isBook = (name: string) => name === "book";
/** Whether `enchant_randomly` gives the enchantment to the item. */
const fits = (name: string, item: string) => isBook(item) || enchantments[name]![4].test(item);
const primary = (name: string, item: string) => isBook(item) || (enchantments[name]![5] ?? enchantments[name]![4]).test(item);

/** Java's `enchantable` component of each item, by material, which was a fixed number of the item before 1.21.2. */
const materials = {
  tool: {wooden: 15, stone: 5, copper: 13, iron: 14, diamond: 10, golden: 22, netherite: 15},
  armor: {leather: 15, copper: 8, chainmail: 12, iron: 9, diamond: 10, golden: 25, netherite: 15, turtle: 9},
} as Record<string, Record<string, number>>;
function enchantability(item: string): number {
  if (/^(book|bow|crossbow|trident|fishing_rod)$/.test(item)) return 1;
  if (mace.test(item)) return 15;
  const [, material = "", piece = ""] = /^([a-z]+)_([a-z]+)$/.exec(item) ?? [];
  return materials[armor.test("_" + piece) ? "armor" : /^(sword|spear|axe|pickaxe|shovel|hoe)$/.test(piece) ? "tool" : ""]?.[material] ?? 0;
}

type Leveled = readonly [name: string, level: number];
const weightOf = ([name]: Leveled) => enchantments[name]![0];
function weighted(candidates: readonly Leveled[], dice: LootDice): Leveled {
  let left = dice.int(candidates.reduce((sum, one) => sum + weightOf(one), 0));
  return candidates.find(one => (left -= weightOf(one)) < 0)!;
}
/** Before 1.21, Silk Touch also excluded these. */
const silkTouch = ["silk_touch looting", "silk_touch luck_of_the_sea"].map(words);
/** Before 1.20.5, Impaling went with the others that raise damage. */
const beforeImpaling = exclusive.map(group => group.filter(name => name !== "impaling"));
const conflicts = {"1.21": [...exclusive, ...silkTouch], "1.20.5": [...beforeImpaling, ...silkTouch]};

function withLevels(item: string, {options, before}: Extract<RandomEnchant, {kind: "enchantWithLevels"}>, start: number, dice: LootDice): Leveled[] {
  const value = enchantability(item);
  if (!value) return [];
  const step = Math.floor(value / 4) + 1, raised = start + 1 + dice.int(step) + dice.int(step);
  const factor = Math.fround(Math.fround(Math.fround(dice.float() + dice.float()) - 1) * Math.fround(0.15));
  let level = Math.max(1, Math.floor(Math.fround(raised + Math.fround(raised * factor)) + 0.5));
  let candidates = options.flatMap((name): Leveled[] => {
    if (!primary(name, item)) return [];
    const [, highest, min, max] = enchantments[name]!;
    for (let l = highest; l > 0; l--) if (level >= min[0] + min[1] * (l - 1) && level <= max[0] + max[1] * (l - 1)) return [[name, l]];
    return [];
  });
  if (!candidates.length) return [];
  const drawn = [weighted(candidates, dice)], groups = before ? conflicts[before] : exclusive;
  const compatible = (a: string, b: string) => a !== b && !groups.some(group => group.includes(a) && group.includes(b));
  while (dice.int(50) <= level) {
    candidates = candidates.filter(([name]) => compatible(name, drawn.at(-1)![0]));
    if (!candidates.length) break;
    drawn.push(weighted(candidates, dice));
    level = Math.floor(level / 2);
  }
  return drawn;
}

/** The enchantments Java adds to an item, as [name, level] without a namespace. Undefined when it leaves the item, also a book, as it is. */
export function drawEnchantments(fn: RandomEnchant, id: string, dice: LootDice, number: (n: LootNumber) => number): Leveled[] | undefined {
  const item = plain(id);
  if (fn.kind === "enchantWithLevels") {
    const drawn = withLevels(item, fn, number(fn.levels), dice);
    return drawn.length || isBook(item) ? drawn : undefined;
  }
  const options = fn.any ? fn.options : fn.options.filter(name => fits(name, item));
  if (!options.length) return;
  const name = options[dice.int(options.length)]!, highest = enchantments[name]![1];
  return [[name, highest > 1 ? 1 + dice.int(highest) : 1]];
}

/** What the function can give the item, without the levels. */
export const possibleEnchantments = (fn: RandomEnchant, id: string): string[] => {
  const item = plain(id);
  return fn.kind === "enchantWithLevels" ? enchantability(item) ? fn.options.filter(name => primary(name, item)) : []
    : fn.any ? fn.options : fn.options.filter(name => fits(name, item));
};
