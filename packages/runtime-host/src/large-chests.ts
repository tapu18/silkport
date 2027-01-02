import { ItemStack, system, world, type Block, type Container, type Dimension, type Vector3 } from "@minecraft/server";
import { isolatedAir } from "./decorated-pot.ts";
import { attempt } from "./host-result.ts";

// Java keeps the items of each half of a large chest by itself; Bedrock shows both halves one container of 54 slots. Which half
// has the first 27 follows from how the chests came into the world, which no script can read (#889). A copy tells it (#956):
// right after a structure is placed, its halves are still two containers, and each has its own 27 slots (poc/large-chest).
// A LOAD structure block places halves whose order the converter chose (#1171).

/** The part of a container that reads and writes by slot. */
export type SlotContainer = Pick<Container, "size" | "emptySlotsCount" | "getItem" | "setItem" | "clearAll">;
type Half = "first" | "second";
const HALF = 27;
let chosen: Half | undefined;

/** Runs a write to the half of a large chest whose place among the 54 slots is known. */
export function inHalf<T>(half: Half | undefined, run: () => T): T {
  const before = chosen;
  chosen = half;
  try { return run(); } finally { chosen = before; }
}

/** What this tick's reads found, by dimension and position. */
const halves = new Map<string, Half>();
let readTick = -1;
const reported = new Set<string>();
const keyOf = (dimension: Dimension, {x, y, z}: Vector3) => `${dimension.id} ${x} ${y} ${z}`;

/** Forget the halves: something may have broken or placed a chest. */
export function forgetHalves(): void { halves.clear(); }

const sides = [{x: 1, z: 0}, {x: 0, z: 1}, {x: -1, z: 0}, {x: 0, z: -1}] as const;
const structure = "je2be:large_chest";
const chestAt = (dimension: Dimension, at: Vector3): Container | undefined => dimension.getBlock(at)?.getComponent("minecraft:inventory")?.container;

/** Undefined also where no chunk is loaded. */
function sizeAt(dimension: Dimension, at: Vector3): number | undefined {
  const size = attempt(() => chestAt(dimension, at)?.size);
  return size.ok ? size.value : undefined;
}

/** Places for a copy of both halves, the lower corner first. From the top, where most worlds are empty. */
function emptySpots(dimension: Dimension, {x, z}: Vector3, by: {x: number; z: number}): [Vector3, Vector3] | undefined {
  const {min, max} = dimension.heightRange;
  for (const [dx, dz] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]] as const) for (let y = max - 2; y > min; y--) {
    const low = {x: x + dx, y, z: z + dz}, high = {x: low.x + by.x, y, z: low.z + by.z};
    if (isolatedAir(dimension, low) && isolatedAir(dimension, high)) return [low, high];
  }
}

/** Whether the first of two blocks has the slots 0-26 of the large chest that they form. Undefined if they form none. */
function leads(dimension: Dimension, from: Vector3, to: Vector3): boolean | undefined {
  const spots = emptySpots(dimension, from, {x: to.x - from.x, z: to.z - from.z});
  if (!spots) throw Error("no empty loaded places near it to copy it to");
  const [low, high] = spots, print = ({x, y, z}: Vector3) => `${x} ${y} ${z}`;
  try {
    // Bedrock leaves out a half whose other half is not copied with it, and then may throw.
    attempt(() => dimension.runCommand(`clone ${print(from)} ${print(to)} ${print(low)}`));
    const copy = chestAt(dimension, low);
    if (copy?.size !== 2 * HALF) return;
    copy.clearAll();
    copy.setItem(0, new ItemStack("minecraft:stick"));
    world.structureManager.delete(structure);
    world.structureManager.place(world.structureManager.createFromWorld(structure, dimension, low, high, {includeEntities: false}), dimension, low);
    const marked = spots.map(at => { const half = chestAt(dimension, at); return half?.size === HALF ? !!half.getItem(0) : undefined; });
    if (marked[0] === undefined || marked[1] !== !marked[0]) throw Error("its copy does not show two halves");
    return marked[0];
  } finally {
    // Emptied first: what is inside would drop.
    for (const at of spots) { chestAt(dimension, at)?.clearAll(); dimension.setBlockType(at, "minecraft:air"); }
    world.structureManager.delete(structure);
  }
}

/** The place of a half of a large chest among the 54 slots. Undefined when its other half is not loaded. */
function findHalf({dimension, location: at}: Block): Half | undefined {
  if (readTick !== system.currentTick) forgetHalves();
  readTick = system.currentTick;
  const key = keyOf(dimension, at), known = halves.get(key);
  if (known) return known;
  for (const {x, z} of sides) {
    const other = {x: at.x + x, y: at.y, z: at.z + z};
    if (sizeAt(dimension, other) !== 2 * HALF) continue;
    const first = x + z > 0, lead = first ? leads(dimension, at, other) : leads(dimension, other, at);
    if (lead === undefined) continue;
    halves.set(key, lead === first ? "first" : "second");
    halves.set(keyOf(dimension, other), lead === first ? "second" : "first");
    return halves.get(key)!;
  }
}

/** The same. Undefined also when no copy can be made, and says why. */
function halfOf(block: Block): Half | undefined {
  const found = attempt(() => {
    const half = findHalf(block);
    if (!half) throw Error("its other half is not loaded");
    return half;
  });
  if (found.ok) return found.value;
  const key = keyOf(block.dimension, block.location);
  if (!reported.has(key)) {
    reported.add(key);
    console.warn(`[je2be] large chest at ${key}: cannot tell its halves apart: ${found.error.message}`);
  }
}

const besides = ({location: {x, y, z}}: Block): Vector3[] => sides.map(side => ({x: x + side.x, y, z: z + side.z}));

/** Whether the half of a large chest can only be told after a chunk next to it is loaded. */
export function awaitsOtherHalf(container: Container, block: Block): boolean {
  if (container.size !== 2 * HALF) return false;
  const loaded = (at: Vector3) => { const found = attempt(() => block.dimension.getBlock(at)); return found.ok && !!found.value; };
  if (besides(block).every(loaded)) return false;
  const half = attempt(() => findHalf(block));
  return half.ok && !half.value;
}

/** The large chests next to a large chest. One of them is its other half. */
export function nextHalves(block: Block): Vector3[] {
  if (sizeAt(block.dimension, block.location) !== 2 * HALF) return [];
  return besides(block).filter(at => sizeAt(block.dimension, at) === 2 * HALF);
}

/** The container of one Java block: the whole container, or its half of a large chest. Undefined for an unknown half. */
export function singleContainer(container: Container, block: Block): SlotContainer | undefined {
  if (container.size <= HALF) return container;
  const half = container.size === 2 * HALF ? chosen ?? halfOf(block) : undefined;
  if (!half) return;
  const from = half === "first" ? 0 : HALF, slots = Array.from({length: HALF}, (_, slot) => from + slot);
  return {
    size: HALF,
    get emptySlotsCount() { return slots.filter(slot => !container.getItem(slot)).length; },
    getItem: slot => container.getItem(from + slot),
    setItem: (slot, stack) => container.setItem(from + slot, stack),
    clearAll: () => { for (const slot of slots) container.setItem(slot); },
  };
}
