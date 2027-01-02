import type { Block } from "@minecraft/server";
import type { Heightmap } from "@je2be/core/host";
import { isNoFloor } from "./no-floor.ts";

// Java の 4 種のハイトマップの高さ（#2051）。どのブロックを数えるかは Java 26.4.1 の全状態の実測（poc/heightmaps/results.java.json）に
// 合わせ、対応表の Bedrock の ID と合うことを counted-blocks.data.test.ts で確かめる。Java の状態で結果を変えるのは waterlogged だけ。

const fluids = /^minecraft:(?:(?:flowing_)?(?:water|lava)|bubble_column|kelp|seagrass)$/;

/** Whether Java's heightmap counts a Bedrock block that is not air. */
export function countsIn(heightmap: Heightmap, {typeId, isWaterlogged}: Pick<Block, "typeId" | "isWaterlogged">): boolean {
  if (heightmap === "world_surface") return true;
  // What `spreadplayers` stands on is just what `ocean_floor` counts.
  if (heightmap === "ocean_floor") return !isNoFloor(typeId);
  if (isWaterlogged || fluids.test(typeId)) return true;
  return !isNoFloor(typeId) && !(heightmap === "motion_blocking_no_leaves" && /_leaves(?:_flowered)?$/.test(typeId));
}
