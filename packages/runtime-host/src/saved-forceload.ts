import { world } from "@minecraft/server";
import type { SavedForceloadArea } from "@je2be/core/host";
import { chunkCount } from "./restore-batches.ts";
import { loadTickingArea } from "./ticking-area.ts";

// The chunks that Java had saved as forced (#652), and their removal by `forceload remove` (#1960). A removal cuts the
// chunks out of the areas, and what is left is saved, because the areas are made again at every world load.

/** What is left of the areas of the pack, as `[dimension, min x, min z, max x, max z]`. Absent until something is removed. */
export const SAVED_FORCELOAD_PROPERTY = "je2be:saved_forceload";
type Bounds = Pick<SavedForceloadArea, "min" | "max">;
type SavedRow = [dimension: string, minX: number, minZ: number, maxX: number, maxZ: number];

let areas: SavedForceloadArea[] = [];

/** The areas are disjoint, so their chunks name them. */
export const savedForceloadId = ({dimension, min, max}: SavedForceloadArea): string => `je2be_saved_forceload_${[dimension, min.x, min.z, max.x, max.z].join("_")}`;

const areaOptions = ({dimension, min, max}: SavedForceloadArea) => ({
  dimension: world.getDimension(dimension),
  from: {x: min.x * 16, y: 0, z: min.z * 16},
  to: {x: max.x * 16, y: 0, z: max.z * 16},
});

const deferred = (area: SavedForceloadArea, error: unknown) =>
  console.warn(`[je2be] saved forceload area deferred until next world load ${JSON.stringify(area)}: ${error}`);

/** Take the areas of the pack, without what was removed in this world. */
export function readSavedForceload(initial: SavedForceloadArea[]): void {
  const saved = world.getDynamicProperty(SAVED_FORCELOAD_PROPERTY);
  areas = typeof saved !== "string" ? initial
    : (JSON.parse(saved) as SavedRow[]).map(([dimension, minX, minZ, maxX, maxZ]) => ({dimension, min: {x: minX, z: minZ}, max: {x: maxX, z: maxZ}}));
}

export const missingSavedForceload = (): boolean => areas.some(area => !world.tickingAreaManager.hasTickingArea(savedForceloadId(area)));

/** Skips the areas that would leave fewer than `reserve` chunks for the restore of entities. */
export async function restoreSavedForceload(reserve = 0): Promise<void> {
  // Script API areas are scoped to this pack and disappear when the world closes.
  for (const area of areas) {
    const id = savedForceloadId(area);
    try {
      const manager = world.tickingAreaManager;
      if (manager.hasTickingArea(id)) continue;
      if (reserve && manager.chunkCount + chunkCount(area) + reserve > manager.maxChunkCount) continue;
      await loadTickingArea(id, areaOptions(area));
    } catch (error) {
      deferred(area, error);
    }
  }
}

/** `area` without the chunks of `cut`, which shares some with it: the rows north and south of it, and its sides. */
function subtract({dimension, min, max}: SavedForceloadArea, cut: Bounds): SavedForceloadArea[] {
  const north = Math.max(min.z, cut.min.z), south = Math.min(max.z, cut.max.z);
  const parts: Bounds[] = [
    {min, max: {x: max.x, z: north - 1}},
    {min: {x: min.x, z: north}, max: {x: cut.min.x - 1, z: south}},
    {min: {x: cut.max.x + 1, z: north}, max: {x: max.x, z: south}},
    {min: {x: min.x, z: south + 1}, max},
  ];
  return parts.filter(part => part.min.x <= part.max.x && part.min.z <= part.max.z).map(part => ({dimension, ...part}));
}

const overlaps = (a: Bounds, b: Bounds) => a.min.x <= b.max.x && b.min.x <= a.max.x && a.min.z <= b.max.z && b.min.z <= a.max.z;

/**
 * Remove the saved chunks of a dimension, or those in `cut`, and return how many there were. BDS frees the capacity of an
 * area at once, and keeps the chunks and entities of an area that is made again in the same tick
 * (`forced-areas.servers.test.ts`).
 */
export function removeSavedForceload(dimension: string, cut?: Bounds): number {
  const hit = areas.filter(area => area.dimension === dimension && (!cut || overlaps(area, cut)));
  if (!hit.length) return 0;
  const left = cut ? hit.flatMap(area => subtract(area, cut)) : [];
  const count = (list: SavedForceloadArea[]) => list.reduce((sum, area) => sum + chunkCount(area), 0);
  areas = [...areas.filter(area => !hit.includes(area)), ...left];
  world.setDynamicProperty(SAVED_FORCELOAD_PROPERTY, JSON.stringify(areas.map(({dimension, min, max}): SavedRow => [dimension, min.x, min.z, max.x, max.z])));
  const manager = world.tickingAreaManager;
  for (const area of hit) if (manager.hasTickingArea(savedForceloadId(area))) manager.removeTickingArea(savedForceloadId(area));
  // Never settles for an area that is removed again before it has loaded.
  for (const area of left) {
    try { manager.createTickingArea(savedForceloadId(area), areaOptions(area)).catch(error => deferred(area, error)); }
    catch (error) { deferred(area, error); }
  }
  return count(hit) - count(left);
}
