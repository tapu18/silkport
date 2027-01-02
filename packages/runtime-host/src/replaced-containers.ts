import { world, type Block, type Dimension, type ItemStack, type Vector3 } from "@minecraft/server";
import type { Position } from "@je2be/core/host";
import { placesTemplate, writtenBounds } from "./block-writes.ts";
import { copiedDrops } from "./broken-copies.ts";
import { blocksIn, plain, savedWithNbt } from "./decorated-pot.ts";
import { splitBox } from "./fill-split.ts";
import { attempt } from "./host-result.ts";
import { singleContainer } from "./large-chests.ts";

// Java drops what is in a container when a structure template puts a block without a block entity there. Bedrock deletes it
// (#2252). Shulker boxes drop nothing in Java, campfires drop their food in Bedrock too, and pots are in decorated-pot.ts.
// No script API shows what is in a crafter, a shelf or a chiseled bookshelf, so a copy of them is broken (#2280).

const hidden = ["crafter", "chiseled_bookshelf",
  ...["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar", "bamboo", "crimson", "warped"].map(wood => `${wood}_shelf`),
].map(type => `minecraft:${type}`);
const holders = [...hidden, ...[
  "chest", "trapped_chest", ...["", "exposed_", "weathered_", "oxidized_"].flatMap(age => [`${age}copper_chest`, `waxed_${age}copper_chest`]),
  "barrel", "hopper", "dispenser", "dropper", "brewing_stand", ...["furnace", "blast_furnace", "smoker"].flatMap(type => [type, `lit_${type}`]),
  "lectern", "jukebox",
].map(type => `minecraft:${type}`)];

/** The stacks in a block whose contents no script API shows. */
function hiddenStacks(block: Block): ItemStack[] {
  const shelf = block.typeId === "minecraft:chiseled_bookshelf";
  if (shelf && block.permutation.getAllStates()["books_stored"] === 0) return [];
  const stacks = copiedDrops(block);
  // Bookshelves do not drop themselves. The others do under the game rule, next to any of their kind inside.
  if (shelf || !world.gameRules.doTileDrops) return stacks;
  const own = stacks.findIndex(stack => stack.typeId === block.typeId && stack.amount === 1 && plain(stack));
  if (own < 0) throw Error("its copy did not drop itself");
  return stacks.filter((_, index) => index !== own);
}

/** The stacks that the block itself holds: of a large chest, only those of its half. */
function stacksIn(block: Block): ItemStack[] {
  if (hidden.includes(block.typeId)) return hiddenStacks(block);
  const record = block.getComponent("minecraft:record_player")?.getRecord();
  if (record) return [record];
  const whole = block.getComponent("minecraft:inventory")?.container;
  // Most containers are empty, and telling the halves of a large chest apart takes a copy.
  if (!whole || whole.emptySlotsCount === whole.size) return [];
  const container = singleContainer(whole, block);
  return container ? Array.from({length: container.size}, (_, slot) => container.getItem(slot)).filter(stack => stack !== undefined) : [];
}

function holdersIn(dimension: Dimension, boxes: NonNullable<ReturnType<typeof writtenBounds>>): {at: Vector3; stacks: ItemStack[]}[] {
  return blocksIn(dimension, boxes.flatMap(box => splitBox(box)), holders).flatMap(at => {
    const block = dimension.getBlock(at), read = attempt(() => block ? stacksIn(block) : []);
    if (!read.ok) console.warn(`[je2be] container at ${dimension.id} ${at.x} ${at.y} ${at.z}: cannot read what a template may drop: ${read.error.message}`);
    return read.ok && read.value.length ? [{at, stacks: read.value}] : [];
  });
}

/** Call the result right after the command. */
export function watchContainersForCommand(dimension: string, origin: Position | undefined, command: string): (() => void) | undefined {
  if (!placesTemplate(command)) return;
  const boxes = writtenBounds(origin, command);
  if (!boxes) return;
  const found = attempt(() => { const target = world.getDimension(dimension); return {target, held: holdersIn(target, boxes)}; });
  if (!found.ok || !found.value.held.length) return;
  const {target, held} = found.value;
  return () => {
    for (const {at, stacks} of held) {
      const now = attempt(() => target.getBlock(at)?.typeId);
      // The template has a container here, or nothing at all.
      if (!now.ok || now.value === undefined || savedWithNbt.test(now.value)) continue;
      for (const stack of stacks) target.spawnItem(stack, {x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5});
    }
  };
}
