import type { Dimension } from "@minecraft/server";
import type { Heightmap } from "@je2be/core/host";
import { filledBelow } from "./block-column.ts";
import { countsIn } from "./counted-blocks.ts";

/** The first height above the surface: the bottom of the dimension in an empty column, undefined in one that is not loaded. */
export function heightOf(dimension: Dimension, x: number, z: number, heightmap: Heightmap): number | undefined {
  const {min, max} = dimension.heightRange;
  if (!dimension.isChunkLoaded({x, y: min, z})) return;
  for (const y of filledBelow(dimension, x, z, max, min)) {
    if (heightmap === "world_surface" || countsIn(heightmap, dimension.getBlock({x, y, z})!)) return y + 1;
  }
  return min;
}
