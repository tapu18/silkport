import { BlockVolume, system, world, type Block, type Dimension, type Entity, type ItemStack, type Vector3 } from "@minecraft/server";
import { BEDROCK_BLOCK_LIMIT, dimensionId, type Position } from "@je2be/core/host";
import { breakPlaced, cloneTo, copySpot, dropsAt, UnreadableCopy } from "./broken-copies.ts";
import { breaksBlocks, clonedBounds, contains, placesTemplate, writesBlocks, writtenBounds, type Bounds } from "./block-writes.ts";
import { blockBox, splitBox, volume } from "./fill-split.ts";
import { attempt } from "./host-result.ts";
import { probeHooks } from "./probe-hooks.ts";

// The item inside a decorated pot (#1033). No script API exposes it, so a copy of the pot is broken and its drops are read,
// all in one tick (measured in poc/block-nbt-keys, #1006). The pot itself stays as it is.

export const potType = "minecraft:decorated_pot";
/** The pot could not be read. It is not the same as an empty pot: conditions on it fail. */
export class UnreadablePot extends UnreadableCopy {}

type Read = {at: Vector3; dimension: string} & Broken;
/** What this tick's reads found, so that a pot is copied once however many lines read it. */
const reads = new Map<string, Read>();
let readTick = -1;
const reported = new Set<string>();

/** An item of a block without a name or lore. */
export const plain = (stack: ItemStack) => stack.nameTag === undefined && !stack.getRawLore().length;

/** What a pot dropped. `own` is the pot itself, which keeps its sherds; unknown without the game rule for block drops. */
type Broken = {own: ItemStack | undefined; stack: ItemStack | undefined};

/** Break the pot that `place` puts at the spot, and take what it drops. */
function breakAt(dimension: Dimension, spot: Vector3, place: () => void): Broken {
  const stacks = breakPlaced(dimension, spot, place);
  // Without the game rule the pot drops only its contents.
  let own: ItemStack | undefined;
  if (world.gameRules.doTileDrops) {
    const pots = stacks.filter(stack => stack.typeId === potType && stack.amount === 1);
    own = pots.find(plain) ?? pots[0];
    if (!own) throw new UnreadablePot("the copy of the pot dropped nothing");
    stacks.splice(stacks.indexOf(own), 1);
  }
  if (stacks.length > 1) throw new UnreadablePot("the copy of the pot dropped more than one stack");
  return {own, stack: stacks[0]};
}

function readPot(pot: Block): Read {
  if (readTick !== system.currentTick) forgetPots();
  readTick = system.currentTick;
  const dimension = pot.dimension.id.replace(/^minecraft:/, ""), at = pot.location, key = `${dimension} ${at.x} ${at.y} ${at.z}`;
  const known = reads.get(key);
  if (known) return known;
  try {
    const spot = copySpot(pot);
    const read = {at, dimension, ...breakAt(pot.dimension, spot, () => cloneTo(pot, spot))};
    reads.set(key, read);
    return read;
  } catch (error) {
    const reason = error instanceof UnreadableCopy ? error.message : String(error);
    if (!reported.has(key)) {
      reported.add(key);
      console.warn(`[je2be] decorated pot at ${key}: cannot read the item: ${reason}`);
    }
    throw new UnreadablePot(`cannot read the item of the decorated pot: ${reason}`);
  }
}

/** The stack in a pot, or undefined for an empty one. Throws `UnreadablePot` when the pot cannot be read. */
export const potItem = (pot: Block): ItemStack | undefined => readPot(pot).stack;

/**
 * Take the item out of a pot (#1921). A copy of an empty pot over it leaves no item behind and never opens the place of the
 * pot, so what is attached to it stays (poc/pot-empty). The empty pot has no sherds, and no script can give it any.
 */
export function emptyPot(pot: Block): void {
  const {dimension, permutation, isWaterlogged} = pot, read = readPot(pot), at = `${pot.x} ${pot.y} ${pot.z}`;
  const spot = copySpot(pot), from = `${spot.x} ${spot.y} ${spot.z}`;
  const {own} = breakAt(dimension, spot, () => {
    dimension.setBlockPermutation(spot, permutation);
    if (!dimension.runCommand(`clone ${from} ${from} ${at}`).successCount) throw new UnreadablePot("Bedrock did not replace the pot");
    // The copy brings the air of its place along.
    if (isWaterlogged) pot.setWaterlogged(true);
  });
  // An item from a script stacks with no pot that was placed, so the pots are compared with each other.
  if (own && read.own && !own.isStackableWith(read.own)) console.warn(`[je2be] decorated pot at ${read.dimension} ${at}: emptied, but its sherds are lost`);
  read.own = own;
  read.stack = undefined;
}

/** Forget the reads: something other than a runtime command may have changed the pots. */
export function forgetPots(): void { reads.clear(); }

/** Forget the pots that a delegated command may have replaced. */
export function forgetPotsForCommand(dimension: string, origin: Position | undefined, command: string): void {
  if (!reads.size || !writesBlocks(command)) return;
  const bounds = writtenBounds(origin, command), written = dimension.replace(/^minecraft:/, "");
  for (const [key, {at, dimension: where}] of reads) {
    if (where === written && (!bounds || bounds.some(box => contains(box, [at.x, at.y, at.z])))) reads.delete(key);
  }
}

/**
 * Bedrock blocks whose Java block has a block entity, so that a structure template keeps NBT for them. Java deletes the
 * item of a pot under these, but drops it when the template puts air or any other block there (#1167).
 */
export const savedWithNbt = new RegExp(`^minecraft:(?:${[
  "(?:.+_)?chest", "(?:.+_)?shulker_box", "barrel", "hopper", "dispenser", "dropper", "crafter", "(?:lit_)?(?:furnace|blast_furnace|smoker)", "brewing_stand",
  "decorated_pot", "lectern", "jukebox", "chiseled_bookshelf", ".+_shelf", "(?:soul_)?campfire", "(?:.+_)?(?:standing|wall|hanging)_sign", "(?:standing|wall)_banner",
  ".+_(?:skull|head)", "(?:.+_)?command_block", "structure_block", "jigsaw", "(?:mob|trial)_spawner", "vault", "beacon", "conduit", "bell", "enchanting_table",
  "end_portal", "end_gateway", "(?:un)?powered_comparator", "daylight_detector(?:_inverted)?", "(?:calibrated_)?sculk_sensor", "sculk_(?:catalyst|shrieker)", "bee_nest", "beehive",
  "suspicious_(?:sand|gravel)", "potent_sulfur", "creaking_heart", "(?:.+_)?copper_golem_statue",
].join("|")})$`);

const inBlock = ({location: {x, y, z}}: Entity, at: Vector3) => Math.floor(x) === at.x && Math.floor(y) === at.y && Math.floor(z) === at.z;

/**
 * Besides pots, the containers that drop their unopened loot table when a structure replaces them (#2196). They do so under
 * every block, even the same one. The other containers, and items that are already there, just vanish.
 */
const dropsLoot = [potType, "minecraft:chest", "minecraft:trapped_chest", "minecraft:barrel",
  ...["", "exposed_", "weathered_", "oxidized_"].flatMap(age => [`minecraft:${age}copper_chest`, `minecraft:waxed_${age}copper_chest`])];

/** The pots, or the blocks of other types, in the boxes. Blocks that are not loaded are left out: Bedrock does not write them now. */
export function blocksIn(dimension: Dimension, boxes: readonly Bounds[], types: readonly string[] = [potType]): Vector3[] {
  return boxes.flatMap(({from: [x, y, z], to: [x2, y2, z2]}) => {
    if (x === x2 && y === y2 && z === z2) return types.includes(dimension.getBlock({x, y, z})?.typeId ?? "") ? [{x, y, z}] : [];
    const found = dimension.getBlocks(new BlockVolume({x, y, z}, {x: x2, y: y2, z: z2}), {includeTypes: [...types]}, true);
    return [...found.getBlockLocationIterator()];
  });
}

/**
 * Chunk sections by whether they hold no pot, while lines that only write blocks follow each other (#1692). A query of a
 * whole section costs as much as one of a few blocks, and answers for the next lines too. Undefined outside such a run.
 */
let potFree: Map<string, boolean> | undefined;
export function potFreeRun(open: boolean): void { potFree = open ? new Map() : undefined; }

/** The box in whole sections. */
const sectionsOf = ({from, to}: Bounds): Bounds => {
  const box = blockBox([from, to]);
  return {from: box.from.map(n => n >> 4) as Position, to: box.to.map(n => n >> 4) as Position};
};
function sectionKeys(dimension: string, {from, to}: Bounds): string[] {
  const keys: string[] = [], id = dimensionId(dimension);
  for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) keys.push(`${id} ${x} ${y} ${z}`);
  return keys;
}

/** Whether the run already knows, or now finds, that no pot is near the boxes. False says nothing. */
function noPotsNear(dimension: string, boxes: readonly Bounds[]): boolean {
  const known = potFree;
  return !!known && boxes.every(box => {
    const sections = sectionsOf(box);
    if (volume(sections) * 4096 > BEDROCK_BLOCK_LIMIT) return false;
    const keys = sectionKeys(dimension, sections);
    if (keys.some(key => !known.has(key))) {
      const whole = {from: sections.from.map(n => n * 16) as Position, to: sections.to.map(n => n * 16 + 15) as Position};
      const pots = attempt(() => blocksIn(world.getDimension(dimension), [whole]));
      if (!pots.ok) return false;
      for (const key of keys) known.set(key, true);
      for (const {x, y, z} of pots.value) known.set(sectionKeys(dimension, sectionsOf({from: [x, y, z], to: [x, y, z]}))[0]!, false);
    } else if (keys.every(key => known.get(key))) {
      probeHooks.reuse?.hit("no pots", `${dimension} ${[...box.from, ...box.to].join(" ")}`, true, () => !blocksIn(world.getDimension(dimension), [box]).length);
    }
    return keys.every(key => known.get(key));
  });
}

/** A write may have put a pot into the boxes, or anywhere. */
export function potsMayBeIn(dimension: string, boxes: readonly Bounds[] | undefined): void {
  if (!potFree?.size) return;
  if (!boxes) { potFree.clear(); return; }
  for (const box of boxes) for (const key of sectionKeys(dimension, sectionsOf(box))) potFree.delete(key);
}
/** The same for a delegated command, asked before it runs: a `clone` can move the pots of its source. */
export function mayPlacePot(dimension: string, origin: Position | undefined, command: string): boolean {
  if (!potFree) return false;
  if (command.includes("decorated_pot") || placesTemplate(command)) return true;
  if (!/(?:^| run )clone /.test(command)) return false;
  const source = clonedBounds(origin, command);
  return !source || !noPotsNear(dimension, [source]);
}

/**
 * Java deletes the item of a pot that another block replaces; Bedrock drops it (#1167). It appears in the block of the pot
 * during the write, while what neighbors drop comes in a later tick (poc/pot-replace). Call the result right after the write.
 * `template`: a structure template wrote the blocks. Then the loot of chests and barrels is watched too (#2196).
 */
export function watchPots(dimension: string, boxes: readonly Bounds[], template = false): (() => void) | undefined {
  if (!template && noPotsNear(dimension, boxes)) return;
  const found = attempt(() => {
    const target = world.getDimension(dimension);
    return (template ? blocksIn(target, boxes.flatMap(box => splitBox(box)), dropsLoot) : blocksIn(target, boxes)).map(at => ({target, at, before: new Set(dropsAt(target, at).map(entity => entity.id))}));
  });
  if (!found.ok || !found.value.length) return;
  return () => {
    for (const {target, at, before} of found.value) {
      if (template && !savedWithNbt.test(target.getBlock(at)?.typeId ?? "")) continue;
      for (const entity of dropsAt(target, at)) if (!before.has(entity.id) && inBlock(entity, at)) entity.remove();
    }
  };
}

/** {@link watchPots} for a delegated command. Java's destroy mode drops the item too. */
export function watchPotsForCommand(dimension: string, origin: Position | undefined, command: string): (() => void) | undefined {
  if (!writesBlocks(command) || breaksBlocks(command)) return;
  const boxes = writtenBounds(origin, command);
  return boxes && watchPots(dimension, boxes, placesTemplate(command));
}

/** {@link watchPots} for a write of one block through the script API or a command of the host. */
export function replacingPot<T>(dimension: string, at: Position, mode: string, write: () => T): T {
  const settle = mode === "destroy" ? undefined : watchPots(dimension, [{from: at, to: at}]);
  try { return write(); } finally { settle?.(); }
}
