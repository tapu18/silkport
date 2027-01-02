import type { Block, Dimension, Entity, ItemStack, Vector3 } from "@minecraft/server";

// What some blocks hold shows only in what they drop. A copy is broken in empty air and its drops are read, all in one tick
// (measured in poc/block-nbt-keys, #1006, and poc/container-copy-drops, #2280). The block itself stays as it is.

/** No copy could be made or broken. */
export class UnreadableCopy extends Error {}

/** Where the last copy of each chunk was made. */
const spots = new Map<string, Vector3>();

/** Columns of a chunk whose neighbors are in the same chunk, and so loaded with the block. */
const columns = [[8, 8], [3, 3], [12, 3], [3, 12], [12, 12]] as const;
const sides = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** Whether a loaded block is air that touches only air, so that a copy placed there wakes no observer, fluid or redstone. */
export function isolatedAir(dimension: Dimension, {x, y, z}: Vector3): boolean {
  const air = (x: number, y: number, z: number) => dimension.getBlock({x, y, z})?.isAir === true;
  return air(x, y + 1, z) && air(x, y - 1, z) && sides.every(([dx, dz]) => air(x + dx, y, z + dz));
}

function emptySpot({dimension, location}: Block): Vector3 | undefined {
  const {min, max} = dimension.heightRange;
  const air = (x: number, y: number, z: number) => dimension.getBlock({x, y, z})?.isAir === true;
  const free = (at: Vector3) => isolatedAir(dimension, at);
  const west = Math.floor(location.x / 16) * 16, north = Math.floor(location.z / 16) * 16;
  const key = `${dimension.id} ${west} ${north}`, last = spots.get(key);
  if (last && free(last)) return last;
  for (const [dx, dz] of columns) {
    const x = west + dx, z = north + dz;
    // From the top, where most worlds are empty. `run` counts the air blocks above and including y.
    for (let y = max - 1, run = 0; y > min; y--) {
      run = air(x, y, z) ? run + 1 : 0;
      const spot = {x, y: y + 1, z};
      if (run < 3 || !free(spot)) continue;
      spots.set(key, spot);
      return spot;
    }
  }
}

/** A place for a copy of the block. */
export function copySpot(block: Block): Vector3 {
  const spot = emptySpot(block);
  if (!spot) throw new UnreadableCopy("no empty loaded place in the chunk to copy it to");
  return spot;
}

export const dropsAt = (dimension: Dimension, {x, y, z}: Vector3): Entity[] =>
  dimension.getEntities({type: "minecraft:item", location: {x: x + 0.5, y: y + 0.5, z: z + 0.5}, maxDistance: 2});

export function cloneTo({dimension, location: {x, y, z}}: Block, to: Vector3): void {
  const from = `${x} ${y} ${z}`;
  if (!dimension.runCommand(`clone ${from} ${from} ${to.x} ${to.y} ${to.z}`).successCount) throw new UnreadableCopy("Bedrock did not copy it");
}

/** Break the block that `place` puts at the spot, and take what it drops. */
export function breakPlaced(dimension: Dimension, spot: Vector3, place: () => void): ItemStack[] {
  const before = new Set(dropsAt(dimension, spot).map(entity => entity.id)), stacks: ItemStack[] = [];
  try {
    place();
    if (!dimension.runCommand(`setblock ${spot.x} ${spot.y} ${spot.z} air destroy`).successCount) throw new UnreadableCopy("Bedrock did not break the copy");
  } finally {
    // Also the water that a waterlogged copy leaves behind.
    if (dimension.getBlock(spot)?.isAir === false) dimension.setBlockType(spot, "minecraft:air");
    for (const entity of dropsAt(dimension, spot)) {
      if (before.has(entity.id)) continue;
      const stack = entity.getComponent("minecraft:item")?.itemStack;
      if (stack) stacks.push(stack);
      entity.remove();
    }
  }
  return stacks;
}

/** What a copy of the block drops when it is broken: its contents, and with the game rule for block drops most blocks themselves. */
export function copiedDrops(block: Block): ItemStack[] {
  const spot = copySpot(block);
  return breakPlaced(block.dimension, spot, () => cloneTo(block, spot));
}
