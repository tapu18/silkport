import { BlockPistonState, BlockVolume, system, world, type Block, type Dimension, type Vector3 } from "@minecraft/server";
import { movingBlockKey, movingPistonOffset, movingStructureId, nbt, type MovingBlockTable, type NbtCompound } from "@je2be/core/host";
import { isolatedAir } from "./decorated-pot.ts";

// The block entity of a block that a piston moves (#1420). A script sees only `moving_block`; its piston tells the direction,
// and `testforblocks` compares block entities, so a copy of the block is compared with the bundled ones for the same piston,
// all in one tick (measured in poc/moving-piston). The world's block stays as it is.

const movingType = "minecraft:moving_block";
/** A block or its piston could not be read. Conditions on it fail, for `if` and `unless` alike. */
export class UnreadableMovingBlock extends Error {}

/** A piston moves at most 12 blocks, each by one. */
const REACH = 13;
/** Java's `facing` by Bedrock's `facing_direction`, which counts the horizontal ones of pistons the other way. */
const facings = [0, 1, 3, 2, 5, 4];
const facingNames = ["down", "up", "north", "south", "west", "east"] as const;
const directions = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]] as const;

let table: MovingBlockTable = [];
export function setMovingBlocks(blocks: MovingBlockTable): void { table = blocks; }

type Move = {piston: Vector3; facing: number; extending: boolean};
/** What this tick's reads found, by dimension and position. */
const moves = new Map<string, Move>(), carried = new Map<string, string | undefined | UnreadableMovingBlock>();
let readTick = -1;
/** The tick in which each piston started. */
const started = new Map<string, number>();
const reported = new Set<string>();
const keyOf = (dimension: Dimension, {x, y, z}: Vector3) => `${dimension.id} ${x} ${y} ${z}`;

/** The blocks of a piston by Bedrock ID. Java shows a `moving_piston` for the head while it goes out and for the base while it comes back (#1473). */
const parts = new Map<string, {head: boolean; sticky: boolean}>([
  ["minecraft:piston", {head: false, sticky: false}], ["minecraft:sticky_piston", {head: false, sticky: true}],
  ["minecraft:piston_arm_collision", {head: true, sticky: false}], ["minecraft:sticky_piston_arm_collision", {head: true, sticky: true}],
]);
export const isPistonPart = (type: string): boolean => parts.has(type);

type MovingPart = Move & {head: boolean; sticky: boolean};
/** The part of a piston that Java shows as a `moving_piston` now. Undefined for any other block, also for one that a piston carries. */
export function movingPart(block: Block): MovingPart | undefined {
  const part = parts.get(block.typeId);
  if (!part) return;
  const facing = facings[Number(block.permutation.getState("facing_direction"))];
  if (facing === undefined) return;
  const [x, y, z] = directions[facing]!;
  const base = part.head ? block.offset({x: -x, y: -y, z: -z}) : block;
  if (base?.getComponent("minecraft:piston")?.state !== (part.head ? BlockPistonState.Expanding : BlockPistonState.Retracting)) return;
  return {...part, piston: base.location, facing, extending: part.head};
}

/** The Java states of a moving part. */
export const movingPartStates = ({facing, sticky}: MovingPart): Record<string, string> => ({facing: facingNames[facing]!, type: sticky ? "sticky" : "normal"});

/** `progress`: a piston moves for two ticks. */
const progressOf = (dimension: Dimension, piston: Vector3) => nbt.float(started.get(keyOf(dimension, piston)) === system.currentTick - 1 ? 0.5 : 0);

/** The virtual block entity of a moving part, which carries itself. */
export function movingPartRoot({dimension}: Block, {head, sticky, piston, facing, extending}: MovingPart): NbtCompound {
  return nbt.compound({
    [movingBlockKey]: nbt.string(head ? "minecraft:piston_head" : sticky ? "minecraft:sticky_piston" : "minecraft:piston"),
    progress: progressOf(dimension, piston), extending: nbt.byte(extending ? 1 : 0), facing: nbt.byte(facing), source: nbt.byte(1),
  });
}

/** Bedrock tells of a start after the runtime's work of that tick, so the first of the two moving ticks has no start yet. */
export function trackPistons(): void {
  world.afterEvents.pistonActivate.subscribe(({block}) => {
    const tick = system.currentTick;
    for (const [key, at] of started) if (at < tick - 1) started.delete(key);
    started.set(keyOf(block.dimension, block.location), tick);
  });
}

/** Note where every moving piston around a block moves its blocks to. */
function findMoves({dimension, location: {x, y, z}}: Block): void {
  const {min, max} = dimension.heightRange;
  const volume = new BlockVolume({x: x - REACH, y: Math.max(min, y - REACH), z: z - REACH}, {x: x + REACH, y: Math.min(max - 1, y + REACH), z: z + REACH});
  for (const at of dimension.getBlocks(volume, {includeTypes: ["minecraft:piston", "minecraft:sticky_piston"]}, true).getBlockLocationIterator()) {
    const block = dimension.getBlock(at), piston = block?.getComponent("minecraft:piston");
    if (!block || !piston?.isMoving) continue;
    const facing = facings[Number(block.permutation.getState("facing_direction"))], extending = piston.state === BlockPistonState.Expanding;
    if (facing === undefined) continue;
    const by = directions[facing]!, sign = extending ? 1 : -1;
    // The component lists the places that the blocks left.
    for (const from of piston.getAttachedBlocksLocations()) {
      moves.set(keyOf(dimension, {x: from.x + by[0] * sign, y: from.y + by[1] * sign, z: from.z + by[2] * sign}), {piston: {x: at.x, y: at.y, z: at.z}, facing, extending});
    }
  }
}

/** Places for the copy and for the bundled block whose piston is then in the same place. */
function emptySpots({dimension, location: at}: Block, piston: Vector3): [Vector3, Vector3] | undefined {
  const {min, max} = dimension.heightRange, [x, y, z] = movingPistonOffset;
  const from = {x: piston.x - at.x - x, y: piston.y - at.y - y, z: piston.z - at.z - z};
  for (const [dx, dz] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]] as const) {
    // From the top, where most worlds are empty. The bundled block is always above the copy.
    for (let height = max - 2 - from.y; height > min; height--) {
      const copy = {x: at.x + dx, y: height, z: at.z + dz}, bundled = {x: copy.x + from.x, y: copy.y + from.y, z: copy.z + from.z};
      if (isolatedAir(dimension, copy) && isolatedAir(dimension, bundled)) return [copy, bundled];
    }
  }
}

/** The compared block that the piston moves, or undefined for any other. */
function identify(block: Block, {piston, extending}: Move): string | undefined {
  if (!table.length) return;
  const {dimension} = block, spots = emptySpots(block, piston);
  if (!spots) throw new UnreadableMovingBlock("no empty loaded places near the piston to compare the block in");
  const [copy, bundled] = spots, print = ({x, y, z}: Vector3) => `${x} ${y} ${z}`;
  const structure = "je2be:moving_copy";
  world.structureManager.delete(structure);
  const saved = world.structureManager.createFromWorld(structure, dimension, block.location, block.location, {includeEntities: false});
  try {
    world.structureManager.place(saved, dimension, copy);
    const compare = `testforblocks ${print(copy)} ${print(copy)} ${print(bundled)}`;
    for (const [index, [id, states]] of table.entries()) for (let state = 0; state < states; state++) {
      world.structureManager.place(movingStructureId(index, state, extending), dimension, bundled);
      // Bedrock throws when the blocks differ.
      try { if (dimension.runCommand(compare).successCount) return id; } catch { /* Another block. */ }
    }
  } finally {
    // Left in place, they would turn into the blocks they carry.
    for (const spot of spots) dimension.setBlockType(spot, "minecraft:air");
    world.structureManager.delete(structure);
  }
}

export const isMovingType = (type: string): boolean => type === movingType;

/** The virtual block entity of a `moving_block`. Throws `UnreadableMovingBlock` when it cannot be read. */
export function movingPistonRoot(block: Block): NbtCompound {
  const {dimension} = block, tick = system.currentTick, key = keyOf(dimension, block.location);
  if (readTick !== tick) { moves.clear(); carried.clear(); readTick = tick; }
  try {
    if (!moves.has(key)) findMoves(block);
    const move = moves.get(key);
    if (!move) throw new UnreadableMovingBlock("no moving piston is attached to it");
    if (!carried.has(key)) {
      // Searching a closed world for room is slow, so a failure also holds for the tick.
      try { carried.set(key, identify(block, move)); } catch (error) { carried.set(key, new UnreadableMovingBlock(error instanceof UnreadableMovingBlock ? error.message : String(error))); }
    }
    const id = carried.get(key);
    if (id instanceof UnreadableMovingBlock) throw id;
    return nbt.compound({
      ...(id !== undefined && {[movingBlockKey]: nbt.string(id)}),
      progress: progressOf(dimension, move.piston),
      extending: nbt.byte(move.extending ? 1 : 0), facing: nbt.byte(move.facing), source: nbt.byte(0),
    });
  } catch (error) {
    const reason = error instanceof UnreadableMovingBlock ? error.message : String(error);
    if (!reported.has(key)) {
      reported.add(key);
      console.warn(`[je2be] moving block at ${key}: cannot read it: ${reason}`);
    }
    throw new UnreadableMovingBlock(`cannot read the moving block: ${reason}`);
  }
}
