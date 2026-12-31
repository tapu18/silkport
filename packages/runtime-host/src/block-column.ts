import { BlockVolume, type Dimension } from "@minecraft/server";

/**
 * The heights under `y` of the blocks that are not air, from the top down. Bedrock's `getTopmostBlock` passes over plants, water
 * and leaves (#1941), so it only bounds each search.
 */
export function* filledBelow(dimension: Dimension, x: number, z: number, y: number, min: number): Generator<number, undefined> {
  for (let top = y - 1; top >= min;) {
    const from = Math.min(top, dimension.getTopmostBlock({x, z}, top)?.y ?? min);
    const found = [...dimension.getBlocks(new BlockVolume({x, y: from, z}, {x, y: top, z}), {excludeTypes: ["minecraft:air"]}).getBlockLocationIterator()].map(at => at.y);
    yield* found.sort((a, b) => b - a);
    top = from - 1;
  }
  return undefined;
}
