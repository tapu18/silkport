// Which actions Java counts in minecraft.used:<item>, and which of them Bedrock reports (#2054). poc/used-items has the measurements.
import { isConsumableItem, isUsableBlock } from "../features/advancement/triggers.ts";

export type UsedCriterion = `minecraft.used:minecraft.${string}`;
/** The Java item, without a namespace, of the Bedrock IDs that differ from it, for the criteria of one world. */
export type UsedItemTable = readonly (readonly [bedrock: string, java: string])[];

const words = (text: string) => new Set(text.split(" "));
const colors = "white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black".split(" ");
/** Java items that Bedrock keeps as one item. Sticks and books share theirs only with items that survival players cannot get. */
const sharedItems = new Set([...colors.flatMap(color => [`${color}_bed`, `${color}_banner`]),
  ..."arrow spectral_arrow tipped_arrow furnace_minecart hopper_minecart debug_stick knowledge_book test_block test_instance_block".split(" "),
  ..."filled abandoned_camp buried_ancient_city buried_mineshaft buried_treasure buried_trial_chambers desert_pyramid desert_village jungle_pyramid ocean_monument plains_village savanna_village snowy_village swamp_hut taiga_village warm_ocean_ruins woodland_mansion".split(" ").map(name => `${name}_map`)]);
/** Items that Java 1.20 or later has renamed: no use adds to the old name. */
const oldNames = words("grass scute chain");

export type UsedLoss = "shared" | "renamed" | "crossbow" | "shield" | "spear" | "crop" | "bed";
/** Why the runtime does not count the uses of a Java item, given without a namespace, or `undefined` when it does. */
export function usedLoss(item: string): UsedLoss | undefined {
  if (sharedItems.has(item)) return "shared";
  if (oldNames.has(item)) return "renamed";
  if (item === "crossbow" || item === "shield") return item;
  if (item.endsWith("_spear")) return "spear";
  if (item === "carrot" || item === "potato" || item === "sweet_berries" || item === "glow_berries") return "crop";
  return item === "straw_bed" ? "bed" : undefined;
}

const usedInAir = words("egg brown_egg blue_egg snowball ender_pearl experience_bottle splash_potion lingering_potion wind_charge ice_ball "
  + "carrot_on_a_stick warped_fungus_on_a_stick fishing_rod spyglass goat_horn map writable_book written_book elytra turtle_helmet");
const armor = /^(?:leather|chainmail|copper|iron|golden|diamond|netherite)_(?:helmet|chestplate|leggings|boots)$/;
const tool = /_(?:pickaxe|axe|shovel|hoe|sword)$|^(?:mace|trident)$/;

/** Every use in the air counts, also a throw or putting on armor. Eating counts when it ends, and a bow when it shoots. */
export const countsInAir = (item: string): boolean => usedInAir.has(item) || armor.test(item);
export const countsWhenEaten = (item: string): boolean => isConsumableItem(`minecraft:${item}`);
/** Whether letting go after so many ticks shoots or throws. */
export const countsWhenReleased = (item: string, ticks: number): boolean => item === "bow" ? ticks >= 3 : item === "trident" && ticks >= 10;
/** Breaking any block in survival counts once, whether or not the tool is right for it. */
export const countsWhenMining = (item: string): boolean => tool.test(item) || item === "shears";
export const countsWhenHitting = (item: string): boolean => tool.test(item);

/** Blocks that take the held item themselves, by Bedrock ID, and the items that still count there. */
const takers: [block: RegExp, counted: RegExp | undefined][] = [
  [/:(?:jukebox|lectern|respawn_anchor|flower_pot|\w+_shelf)$/, undefined],
  [/:(?:soul_)?campfire$/, /^(?:flint_and_steel|fire_charge|water_bucket|brush)$/],
  [/:cauldron$/, /^(?:(?:water_|lava_|powder_snow_)?bucket|glass_bottle|potion)$/],
];
export interface BlockUse {
  /** The Java item, without a namespace. */
  item: string;
  /** The Bedrock ID of the clicked block after the use. */
  block: string;
  /** Whether this use has placed a block. */
  placed: boolean;
  /** Whether the stack is different after it. */
  changed: boolean;
  sneaking: boolean;
  /** The version rule `uncountedWaterPlants`. */
  uncountedWaterPlants?: boolean | undefined;
}
/** Whether Java counts a successful use on a block. Bedrock reports only those. */
export function countsOnBlock({item, block, placed, changed, sneaking, uncountedWaterPlants}: BlockUse): boolean {
  if (uncountedWaterPlants && (item === "lily_pad" || item === "frogspawn")) return false;
  if (placed) return true;
  const taker = takers.find(([id]) => id.test(block));
  if (taker) return !!taker[1]?.test(item);
  return changed || sneaking || !isUsableBlock(block);
}

/** The rows that the named items need: their own IDs, and the IDs that look like them but are another Java item. */
export function usedItemTable(items: Iterable<{javaId: string; bedrockId: string}>, needs: ReadonlySet<string> | "all"): UsedItemTable {
  const short = (id: string) => id.replace("minecraft:", "");
  return [...items].map(({javaId, bedrockId}) => [short(bedrockId), short(javaId)] as const)
    .filter(([bedrock, java]) => bedrock !== java && usedLoss(java) !== "shared" && (needs === "all" || needs.has(java) || needs.has(bedrock)));
}
