// Command blocks that BE runs and that place air or a dry block where there is water. Bedrock keeps the water of a
// waterlogged block under what a `setblock` or `fill` puts there, and only the runtime removes it (#2262).
import {
  blockAt, child, paletteEntry,
  type BlockDefaults, type BlockState, type CommandBlockInfo, type CommandIR, type MappingLookup, type NbtCompound, type RuntimeState,
} from "@je2be/core";
import { resolveCoordinates, type Box } from "./chain-hazards.ts";

export const keptWater = "水没したブロックの上へ置くと、BE では水が残る";
export const waterChain = "水没したブロックへ空気か乾いたブロックを置く命令があり、残る水も消すため、チェーン全体をランタイムで実行する";

const AIR = /^minecraft:(?:cave_|void_)?air$/;
/** Blocks that have water in them without a state that says so. */
const inWater = /^minecraft:(?:(?:tall_)?seagrass|kelp(?:_plant)?|bubble_column)$/;
const wet = ({name, properties}: BlockState): boolean => properties.waterlogged === "true" || inWater.test(name);

/** A box beyond this is not looked at. Java's default limit of a `fill` is 32,768 blocks. */
const MOST = 1 << 20;

interface Write {
  dimension: string;
  box: Box;
  /** It places a waterlogged block. */
  waters: boolean;
  /** Whether the water of this block stays when the command replaces it. */
  leaves(block: BlockState): boolean;
}

/** What a `setblock` or `fill` writes, where that is known. Without an origin, only absolute coordinates are. */
function writeOf(ir: CommandIR, dimension: string, origin: CommandBlockInfo["pos"] | undefined, mappings: MappingLookup): Write | undefined {
  const {command} = ir;
  if (command?.name === "return" && command.run) return writeOf(command.run, dimension, origin, mappings);
  if (command?.name !== "setblock" && command?.name !== "fill" || ir.context.some(({kind}) => kind === "in")) return;
  const {nodes} = command, value = (name: string) => nodes.find(node => node.kind === "argument" && node.name === name)?.value;
  const placed = value("block"), filter = value("filter");
  if (placed?.kind !== "block" || placed.tag || nodes.some(node => node.kind === "literal" && node.name === "keep")) return;
  const air = AIR.test(placed.id), waters = placed.states.waterlogged === "true";
  if (!air && !mappings.blockProperties(placed.id)?.includes("waterlogged")) return;
  const box = resolveCoordinates(ir, command.name === "fill" ? ["from", "to"] : ["pos", "pos"], origin);
  if (!box || box.min.reduce((product, n, axis) => product * (box.max[axis]! - n + 1), 1) > MOST) return;
  return {dimension, box, waters, leaves: block => (wet(block) || !air && block.name === "minecraft:water")
    && (filter?.kind !== "block" || filter.tag || filter.id === block.name)};
}

const overlap = (a: Box, b: Box): boolean => a.min.every((n, axis) => n <= b.max[axis]! && a.max[axis]! >= b.min[axis]!);

/** Whether the saved chunk has a block in the box whose water stays. */
export function savedWaterIn(chunk: NbtCompound, {box: {min, max}, leaves}: Pick<Write, "box" | "leaves">, defaults?: BlockDefaults): boolean {
  const chunkX = Number(child(chunk, "xPos")?.value) * 16, chunkZ = Number(child(chunk, "zPos")?.value) * 16, sections = child(chunk, "sections");
  if (sections?.type !== "list") return false;
  return sections.value.some(section => {
    const palette = child(child(section, "block_states"), "palette"), sectionY = child(section, "Y");
    if (palette?.type !== "list" || sectionY?.type !== "byte") return false;
    const bottom = sectionY.value * 16;
    if (bottom > max[1] || bottom + 15 < min[1] || !palette.value.some(entry => leaves(paletteEntry(entry, defaults)))) return false;
    for (let y = Math.max(min[1], bottom); y <= Math.min(max[1], bottom + 15); y++)
      for (let z = Math.max(min[2], chunkZ); z <= Math.min(max[2], chunkZ + 15); z++)
        for (let x = Math.max(min[0], chunkX); x <= Math.min(max[0], chunkX + 15); x++) {
          const block = blockAt(chunk, x, y, z, defaults);
          if (block && leaves(block)) return true;
        }
    return false;
  });
}

/**
 * The command blocks that write over water: that of the saved terrain, or of a waterlogged block that another command
 * places. What selectors, macros and moved positions reach is not known here.
 */
export function writesOverWater(
  blocks: readonly CommandBlockInfo[], parse: (source: string) => CommandIR | undefined, functions: RuntimeState, mappings: MappingLookup,
  chunkAt: (dimension: string, x: number, z: number) => NbtCompound | undefined, defaults?: BlockDefaults,
): Set<CommandBlockInfo> {
  const dry: {block: CommandBlockInfo; write: Write}[] = [], watered: {dimension?: string; box: Box}[] = [], found = new Set<CommandBlockInfo>();
  for (const block of blocks) {
    if (!/\b(?:setblock|fill)\b/.test(block.command)) continue;
    const ir = parse(block.command.trim()), write = ir && writeOf(ir, block.dimension, block.pos, mappings);
    if (write?.waters) watered.push(write); else if (write) dry.push({block, write});
  }
  if (!dry.length) return found;
  for (const [, ir] of functions.functions.search(line => line.includes("waterlogged"))) {
    const write = writeOf(ir, "", undefined, mappings);
    if (write?.waters) watered.push({box: write.box});
  }
  const chunks = new Map<string, NbtCompound | undefined>();
  const inTerrain = (write: Write): boolean => {
    const {min, max} = write.box;
    for (let x = min[0] >> 4; x <= max[0] >> 4; x++) for (let z = min[2] >> 4; z <= max[2] >> 4; z++) {
      const key = `${write.dimension} ${x} ${z}`;
      if (!chunks.has(key)) chunks.set(key, chunkAt(write.dimension, x, z));
      const chunk = chunks.get(key);
      if (chunk && savedWaterIn(chunk, write, defaults)) return true;
    }
    return false;
  };
  for (const {block, write} of dry) {
    if (watered.some(({dimension, box}) => (dimension ?? write.dimension) === write.dimension && overlap(box, write.box)) || inTerrain(write)) found.add(block);
  }
  return found;
}
