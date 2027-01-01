// The look of blocks that Java keeps in the block ID, the block state or the block entity, and Bedrock in its block entity (#1171).
// Bedrock turns these data with the structure (poc/structure-looks).
import {
  bannerData, bannerPatterns, bedrockPatterns, blockStateNbt, child, legacyBannerTag, nbt, patternsKey,
  type MappingLookup, type NbtCompound, type NbtTag,
} from "@je2be/core";

type States = Readonly<Record<string, string>>;
export interface BlockLook {
  /** Keys for the Bedrock block entity, with its `id`. */
  saved?: NbtCompound;
  /** Java keys that `saved` holds. */
  done: string[];
  /** What looks different in Bedrock. */
  lost: string[];
}

/** By Java's dye number. */
const colors = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
const facings = ["down", "up", "north", "south", "west", "east"];
/** The order of the list up to Java 26.2, which Bedrock has too. */
const potSides = ["back", "left", "right", "front"];
const brick = "minecraft:brick";
const list = (tag: NbtTag | undefined): NbtTag[] => tag?.type === "list" ? tag.value : [];
const namespaced = (id: string): string => id.includes(":") ? id : "minecraft:" + id;
/** Blocks that always stand in water. Java has no state for it, and Bedrock needs the water in its second layer. */
const aquatic = new Set(["minecraft:seagrass", "minecraft:tall_seagrass", "minecraft:kelp", "minecraft:kelp_plant", "minecraft:bubble_column"]);
export const isInWater = (name: string, states: States): boolean => states.waterlogged === "true" || aquatic.has(name);

function banner(color: string, data: NbtCompound): BlockLook {
  const item = `minecraft:${color}_banner`, old = child(data, "Patterns"), saved = child(data, "patterns");
  const upgraded = old && legacyBannerTag(item, nbt.compound({BlockEntityTag: nbt.compound({Patterns: old})}))?.components.find(([key]) => key === patternsKey)?.[1];
  const layers = list(saved ?? upgraded), known = layers.flatMap(layer => list(bannerPatterns(nbt.list("compound", [layer]))));
  return {
    saved: nbt.compound({id: nbt.string("Banner"), Base: nbt.int(bannerData(item)!), Type: nbt.int(0), ...(known.length && {Patterns: bedrockPatterns(nbt.list("compound", known))})}),
    done: ["patterns", "Patterns"], lost: known.length < Math.max(layers.length, list(old).length) ? ["BE にない旗の模様"] : [],
  };
}

function potSherds(data: NbtCompound, mappings: MappingLookup): BlockLook {
  const sherds = child(data, "sherds");
  if (!sherds) return {done: [], lost: []};
  const ids = potSides.map((side, i) => {
    const entry = sherds.type === "list" ? sherds.value[i] : child(sherds, side), id = entry?.type === "compound" ? child(entry, "id") : entry;
    return id?.type === "string" ? namespaced(id.value) : brick;
  });
  const known = ids.map(id => id === brick ? brick : mappings.scriptItem(id));
  return {
    ...(ids.some(id => id !== brick) && {saved: nbt.compound({id: nbt.string("DecoratedPot"), sherds: nbt.list("string", known.map(id => nbt.string(id ?? brick)))})}),
    done: ["sherds"], lost: known.includes(undefined) ? ["BE にない飾り壺の模様"] : [],
  };
}

function pottedPlant(plant: string, mappings: MappingLookup): BlockLook {
  const id = "minecraft:" + plant.replace(/^(azalea|flowering_azalea)_bush$/, "$1");
  // The states of a plant as it is placed come first in this order.
  const [row] = mappings.placementRows(id).filter(({java}) => (java.states.leaves ?? "none") === "none")
    .sort((a, b) => JSON.stringify(a.java.states) < JSON.stringify(b.java.states) ? -1 : 1);
  if (!row) return {done: [], lost: [`植木鉢の ${id}`]};
  return {saved: nbt.compound({id: nbt.string("FlowerPot"), PlantBlock: blockStateNbt(row.bedrock.id, row.bedrock.states)}), done: [], lost: []};
}

/** The block for a structure that is loaded mirrored. Bedrock turns the heads on the floor the other way round than Java. */
export function mirroredLook<T extends {blockEntity?: NbtCompound}>(block: T): T {
  const {blockEntity} = block, rotation = child(blockEntity, "Rotation");
  if (rotation?.type !== "float" || child(blockEntity, "id")?.value !== "Skull") return block;
  return {...block, blockEntity: nbt.compound(new Map([...blockEntity!.value, ["Rotation", nbt.float(rotation.value > 0 ? rotation.value - 180 : rotation.value + 180)]]))};
}

/** The look of a block, or undefined for a block that Bedrock shows by its states alone. */
export function blockLook(name: string, states: States, data: NbtCompound, mappings: MappingLookup): BlockLook | undefined {
  const block = name.replace(/^minecraft:/, ""), kind = (id: string, value: Record<string, NbtTag>): BlockLook => ({saved: nbt.compound({id: nbt.string(id), ...value}), done: [], lost: []});
  const [, color, type] = /^([a-z_]+?)_(bed|(?:wall_)?banner)$/.exec(block) ?? [], dye = colors.indexOf(color ?? "");
  if (dye >= 0) return type === "bed" ? kind("Bed", {color: nbt.byte(dye)}) : banner(color!, data);
  if (block === "decorated_pot") return potSherds(data, mappings);
  if (block.startsWith("potted_")) return pottedPlant(block.slice("potted_".length), mappings);
  if (/_(?:skull|head)$/.test(block) && states.rotation !== undefined) return kind("Skull", {Rotation: nbt.float(((Number(states.rotation) * 22.5 + 180) % 360) - 180)});
  if (/(?:^|_)shulker_box$/.test(block)) return kind("ShulkerBox", {facing: nbt.byte(Math.max(0, facings.indexOf(states.facing ?? "up")))});
  if (/copper_golem_statue$/.test(block) && (states.copper_golem_pose ?? "standing") !== "standing") return {done: [], lost: ["像の姿勢"]};
}
