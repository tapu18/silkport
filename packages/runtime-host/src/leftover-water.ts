import { BEDROCK_BLOCK_LIMIT, nativeCommandLines, type Position } from "@je2be/core/host";
import { BlockPermutation, LiquidType, world, type Block } from "@minecraft/server";
import { position } from "./block-writes.ts";
import { cloneArea } from "./clone-area.ts";
import { clonedFilter, filledStates, type State } from "./fill-count.ts";
import { blockBox, fillBox, splitBox, volume } from "./fill-split.ts";
import { attempt } from "./host-result.ts";
import { find } from "./remembered-blocks.ts";

// Java's `setblock` and `fill` replace a waterlogged block together with its water. Bedrock keeps the water in the second
// layer: air becomes a water source, and a block that can hold water is waterlogged (#2262). So is one placed into water.

const AIR = "minecraft:air", WATER = ["minecraft:water", "minecraft:flowing_water"];

interface Placement {
  placed: State;
  /** The water can stay. Bedrock removes it itself where the block cannot hold any. */
  keeps: boolean;
  /** Only these blocks are replaced. */
  filters?: State[];
  /** `hollow` also places air inside, `outline` leaves the inside alone. */
  shell?: "hollow" | "outline";
}

const holdsWater = ({id, states}: State): boolean => {
  const held = attempt(() => BlockPermutation.resolve(id, states).canContainLiquid(LiquidType.Water));
  return !held.ok || held.value;
};

const known = new Map<string, Placement | undefined>();
/** What a command places, without its coordinates. Undefined for `keep`, which only writes to air. */
function placement(command: string): Placement | undefined {
  const tail = command.replace(/^(?:setblock (?:\S+ ){3}|fill (?:\S+ ){6})/, "");
  if (known.has(tail)) return known.get(tail);
  const [, plain = tail, shell] = /^(.*) (hollow|outline)$/.exec(tail) ?? [];
  const fill = filledStates(command.startsWith("fill ") && !shell ? command : `fill 0 0 0 0 0 0 ${plain}`);
  const value: Placement | undefined = fill && fill.mode !== "keep" ? {
    placed: fill.placed, keeps: !WATER.includes(fill.placed.id) && (fill.placed.id === AIR || holdsWater(fill.placed)),
    ...(fill.filters && {filters: fill.filters}), ...(shell && {shell: shell as "hollow" | "outline"}),
  } : undefined;
  // Macro lines can name any number of blocks.
  if (known.size >= 256) known.clear();
  known.set(tail, value);
  return value;
}

const is = (block: Block | undefined, {id, states}: State) => block?.typeId === id && block.matches(id, states);
/** Above this many blocks, a `fill` removes the water sources faster than one write each. */
const MANY = 64;

/**
 * Remove the water that Bedrock's `clone` leaves where it copies air or a dry block over water, and where `move` takes a
 * waterlogged block away (#2285). It copies the water of the source itself, and that stays.
 */
function watchClonedWater(dimension: string, origin: Position, command: string): ((applied: boolean) => number) | undefined {
  const lines = nativeCommandLines(command), tokens = lines[0]!.split(" ");
  const corners = [1, 4, 7].map(first => position(tokens.slice(first), origin));
  if (!corners.every(corner => corner !== undefined)) return;
  const {box, to, shift} = cloneArea(corners), masked = tokens[10] === "masked", move = tokens.includes("move", 10);
  if (volume(box) > BEDROCK_BLOCK_LIMIT || shift.every(n => n === 0)) return;
  const filters = lines.flatMap(line => clonedFilter(line) ?? []), whole = !masked && tokens[10] !== "filtered";
  const target = world.getDimension(dimension), blockAt = ([x, y, z]: Position) => target.getBlock({x, y, z});
  const before = attempt(() => {
    const over = find(dimension, to, WATER);
    if (!over.length && !move) return;
    const sources = find(dimension, box, WATER), wet = new Set(sources.map(String));
    const copied = (block: Block | undefined) => whole || (masked ? block?.typeId !== AIR : filters.some(filter => is(block, filter)));
    const covered = over.flatMap(at => {
      const from = at.map((n, axis) => n - shift[axis]!) as Position;
      if (wet.has(String(from))) return [];
      const block = blockAt(from);
      return copied(block) ? [{at, air: block?.typeId === AIR}] : [];
    });
    return {covered, emptied: move ? sources.filter(at => copied(blockAt(at))) : [], drySource: !sources.length};
  });
  if (!before.ok || !before.value) return;
  const {covered, emptied, drySource} = before.value;
  if (!covered.length && !emptied.length) return;
  const empty = (found: readonly Position[], fill: string | undefined) => {
    if (fill && found.length > MANY) { target.runCommand(fill); return; }
    for (const at of found) {
      const block = blockAt(at);
      if (block && WATER.includes(block.typeId)) block.setType(AIR);
    }
  };
  return applied => {
    if (applied) attempt(() => {
      for (const {at, air} of covered) {
        const block = air ? undefined : blockAt(at);
        if (block?.isWaterlogged) block.setWaterlogged(false);
      }
      // Every block was copied and none had water, so all the water that is left there has to go.
      empty(covered.flatMap(({at, air}) => air ? [at] : []), whole && drySource ? fillBox("fill 0 0 0 0 0 0 air replace water", to) : undefined);
      empty(emptied, whole ? fillBox("fill 0 0 0 0 0 0 air", box) : undefined);
    });
    return 0;
  };
}

/**
 * Remove the water that Bedrock leaves behind a `setblock`, `fill` or `clone`. Call the result after a command that Bedrock ran,
 * with whether it wrote anything. It returns how many blocks Java changes that Bedrock and `countFill` do not count: those
 * that already were the placed block, but for the water. `wet`: the command places a waterlogged block.
 */
export function watchLeftoverWater(dimension: string, origin: Position, command: string, wet: boolean): ((applied: boolean) => number) | undefined {
  if (command.startsWith("clone ")) return watchClonedWater(dimension, origin, command);
  if (!/^(?:setblock|fill) /.test(command)) return;
  const write = placement(command);
  if (!write) return;
  const {placed, filters, shell} = write, keeps = write.keeps && !wet;
  if (!keeps && shell !== "hollow") return;
  const tokens = command.split(" ", 7), from = position(tokens.slice(1), origin);
  const to = tokens[0] === "fill" ? position(tokens.slice(4), origin) : from;
  if (!from || !to) return;
  const box = blockBox([from, to]);
  const blockAt = ([x, y, z]: Position) => world.getDimension(dimension).getBlock({x, y, z});
  const dry = (at: Position, air: boolean): boolean => {
    const block = blockAt(at);
    if (air) {
      if (block && WATER.includes(block.typeId)) block.setType(AIR);
    } else if (block?.typeId === placed.id && block.isWaterlogged) {
      block.setWaterlogged(false);
      return true;
    }
    return false;
  };
  if (filters) {
    const air = placed.id === AIR;
    // Air that replaces water itself leaves none.
    const wettable = filters.filter(filter => WATER.includes(filter.id) ? !air : filter.id !== AIR && holdsWater(filter));
    if (!wettable.length) return;
    const before = attempt(() => find(dimension, box, WATER).flatMap(at => {
      const block = blockAt(at);
      return wettable.some(filter => is(block, filter)) ? [{at, same: is(block, placed)}] : [];
    }));
    if (!before.ok || !before.value.length) return;
    return () => before.value.filter(({at, same}) => dry(at, air) && same).length;
  }
  return applied => {
    const settled = attempt(() => {
      const found = find(dimension, box, WATER);
      // The blocks are water sources now, so the same fill removes them, faster than one by one.
      if (placed.id === AIR && !shell && found.length > MANY) {
        for (const part of splitBox(box)) world.getDimension(dimension).runCommand(fillBox("fill 0 0 0 0 0 0 air", part));
        return 0;
      }
      let same = 0;
      for (const at of found) {
        const inside = shell !== undefined && at.every((n, axis) => n > box.from[axis]! && n < box.to[axis]!);
        if (inside ? shell === "outline" : !keeps) continue;
        if (dry(at, inside || placed.id === AIR)) same++;
      }
      return same;
    });
    // `countFill` has counted them, unless Bedrock found nothing to change.
    return settled.ok && !applied ? settled.value : 0;
  };
}
