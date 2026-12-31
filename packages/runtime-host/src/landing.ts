import type { Dimension } from "@minecraft/server";
import { filledBelow } from "./block-column.ts";
import { isNoFloor } from "./no-floor.ts";

// Java の `spreadplayers` が、ブロックの列のどこにエンティティを立たせるか（#1941）。

/**
 * The feet of an entity on the first block, from `highest` down, that has two blocks of air above it. Undefined when that
 * block is no floor in Java. Bedrock's `getTopmostBlock` passes over plants, water and leaves, so it only bounds the search.
 */
export function landingOf(dimension: Dimension, x: number, z: number, highest = Infinity): number | undefined {
  const {min, max} = dimension.heightRange;
  const isAir = (y: number) => y >= max || dimension.getBlock({x, y, z})!.isAir;
  // Java looks at the block over the highest one first. All is air from `max` up.
  let y = Math.min(highest, max);
  let above = isAir(y + 1);
  for (; y >= min; y--) {
    const air = isAir(y);
    if (air && above) break;
    above = air;
  }
  const floor = y < min ? undefined : filledBelow(dimension, x, z, y, min).next().value;
  if (floor === undefined || isNoFloor(dimension.getBlock({x, y: floor, z})!.typeId)) return;
  return floor + 1;
}
