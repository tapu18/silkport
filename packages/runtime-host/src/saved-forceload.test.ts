import { beforeEach, expect, it, vi } from "vitest";
import type { SavedForceloadArea } from "@je2be/core/host";

const fake = vi.hoisted(() => ({property: undefined as string | undefined, writes: 0, areas: new Map<string, {from: {x: number; z: number}; to: {x: number; z: number}}>()}));
vi.mock("@minecraft/server", () => ({
  system: {currentTick: 0, runTimeout: () => 0, clearRun: () => {}},
  world: {
    getDimension: (id: string) => ({id, runCommand: () => ({successCount: 0})}),
    getDynamicProperty: () => fake.property,
    setDynamicProperty: (_key: string, value: string) => { fake.property = value; fake.writes++; },
    tickingAreaManager: {
      chunkCount: 0, maxChunkCount: 300,
      hasTickingArea: (id: string) => fake.areas.has(id),
      createTickingArea: async (id: string, options: {from: {x: number; z: number}; to: {x: number; z: number}}) => {
        if (fake.areas.has(id)) throw Error("name taken");
        fake.areas.set(id, options);
      },
      removeTickingArea: (id: string) => { if (!fake.areas.delete(id)) throw Error("unknown area"); },
    },
  },
}));
import { runTickingArea } from "./forced-areas.ts";
import { readSavedForceload, removeSavedForceload, restoreSavedForceload } from "./saved-forceload.ts";

const area = (minX: number, minZ: number, maxX: number, maxZ: number, dimension = "overworld"): SavedForceloadArea => ({dimension, min: {x: minX, z: minZ}, max: {x: maxX, z: maxZ}});
/** The chunks that the areas hold, each as often as it is held. */
const held = () => [...fake.areas.values()].flatMap(({from, to}) => {
  const chunks = [];
  for (let z = from.z / 16; z <= to.z / 16; z++) for (let x = from.x / 16; x <= to.x / 16; x++) chunks.push(`${x},${z}`);
  return chunks;
}).sort();
/** A world load: BDS has dropped the areas, and the pack brings its own list again. */
const load = async (...areas: SavedForceloadArea[]) => { fake.areas.clear(); readSavedForceload(areas); await restoreSavedForceload(); };

beforeEach(() => { fake.property = undefined; fake.writes = 0; });

it.each([
  ["a hole", area(1, 1, 1, 1), 1], ["a corner beyond the area", area(-5, -5, 0, 1), 2], ["a row", area(-9, 1, 9, 1), 4],
  ["everything", area(0, 0, 3, 2), 12], ["nothing", area(4, 0, 9, 9), 0],
])("cuts %s out of an area, also at the next world load", async (_name, cut, count) => {
  const saved = area(0, 0, 3, 2);
  await load(saved);
  const left = held().filter(chunk => {
    const [x, z] = chunk.split(",").map(Number) as [number, number];
    return x < cut.min.x || x > cut.max.x || z < cut.min.z || z > cut.max.z;
  });
  expect(removeSavedForceload("overworld", cut)).toBe(count);
  expect(held()).toEqual(left);
  expect(removeSavedForceload("overworld", cut)).toBe(0);
  expect(fake.writes).toBe(count ? 1 : 0);
  await load(saved);
  expect(held()).toEqual(left);
});

it("removes only the areas of the dimension with `remove all`", async () => {
  const areas = [area(0, 0, 1, 1), area(5, 5, 5, 5), area(0, 0, 0, 0, "nether")];
  await load(...areas);
  expect(runTickingArea("overworld", "tickingarea remove_all")).toEqual({success: true, result: 0});
  expect(held()).toEqual(["0,0"]);
  await load(...areas);
  expect([...fake.areas.keys()]).toEqual(["je2be_saved_forceload_nether_0_0_0_0"]);
});

it("counts the saved chunks that `forceload remove` hit, and fails when there are none", async () => {
  await load(area(-2, 0, 1, 0));
  expect(runTickingArea("overworld", "tickingarea remove je2be_fl_n4_p0_n1_p3")).toEqual({success: true, result: 2});
  expect(runTickingArea("overworld", "tickingarea remove je2be_fl_n4_p0_n1_p3").success).toBe(false);
  expect(held()).toEqual(["0,0", "1,0"]);
});

it("remembers the removal of an area that could not be made", async () => {
  readSavedForceload([area(0, 0, 1, 0)]);
  fake.areas.clear();
  expect(removeSavedForceload("overworld", area(0, 0, 0, 0))).toBe(1);
  await load(area(0, 0, 1, 0));
  expect(held()).toEqual(["1,0"]);
});
