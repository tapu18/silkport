import type { Block, ItemStack } from "@minecraft/server";
import {
  child, copyNbt, equalNbt, nbt, nbtOrigin,
  type BlockNbtRead, type ContainerPlacement, type ExecutionHost, type ExecutionResult, type ItemBlocks, type NbtCompound, type NbtTag, type Position, type SignLineResolver, type TextFormat,
} from "@je2be/core/host";
import { stackEditor } from "./stack-edit.ts";
import { containerLock, isComparableLock, locksByName, setContainerLock } from "./container-locks.ts";
import { dimensionOf } from "./dimension.ts";
import { forgetHalves, singleContainer, type SlotContainer } from "./large-chests.ts";
import { bedrockDimension } from "./native.ts";
import { editLoadBlock, loadBlockRoot, loadBlockType } from "./load-blocks.ts";
import { awaitsLoot, forgetSavedLoot } from "./saved-loot.ts";
import { isMovingType, movingPart, movingPartRoot, movingPistonRoot, UnreadableMovingBlock } from "./moving-pistons.ts";
import { editSign, signRoot } from "./sign-nbt.ts";
import { emptyPot, potItem, potType } from "./decorated-pot.ts";
import { UnreadableCopy } from "./broken-copies.ts";
import { bookshelfItems, bookshelfType, writtenBookContent } from "./bookshelf.ts";

const fail = (error: string) => ({success: false as const, error});
const saved = {success: true, result: 1} as const;
const unsupported = (reason: string): never => { throw Error("unsupported block NBT: " + reason); };
const at = (dimension: string, [x, y, z]: Position) => dimensionOf(bedrockDimension(dimension)).getBlock({x, y, z});

/** Java keeps these blocks' single item under another key (`RecordItem`, `Book`). */
const withoutItems = new Set(["minecraft:jukebox", "minecraft:lectern"]);
/** Java 26.3 writes no empty `Items` list for shulker boxes. */
const omitsEmptyItems = (block: Block) => block.typeId.endsWith("shulker_box");
/** The Bedrock slot of each Java slot, where the two editions order them differently. */
const slotOrder = new Map([["minecraft:brewing_stand", [1, 2, 3, 0, 4]]]);

/** The container that Java shows as `Items`. */
function itemContainer(block: Block): SlotContainer | undefined {
  const container = withoutItems.has(block.typeId) ? undefined : block.getComponent("minecraft:inventory")?.container;
  return container && singleContainer(container, block);
}

type Slots = {size: number; get(slot: number): ItemStack | undefined; set(slot: number, stack: ItemStack | undefined): void};
function javaSlots(block: Block): Slots | undefined {
  const container = itemContainer(block);
  if (!container) return;
  const order = slotOrder.get(block.typeId);
  const native = (slot: number) => order?.[slot] ?? slot;
  return {size: container.size, get: slot => container.getItem(native(slot)), set: (slot, stack) => container.setItem(native(slot), stack)};
}

const numeric = (tag: NbtTag | undefined): number | undefined =>
  tag && (typeof tag.value === "number" || typeof tag.value === "bigint") ? Math.trunc(Number(tag.value)) : undefined;

/** Sign wax, which needs no other data of the sign. Every other path goes through `edit` below. */
export const blockNbtStore: NonNullable<ExecutionHost["blockNbtStore"]> = (dimension, position, path) => {
  const block = at(dimension, position);
  if (!block) return fail("block NBT store target is not loaded");
  const [first] = path;
  if (path.length !== 1 || first?.kind !== "key" || first.key !== "is_waxed") return fail("unsupported block NBT: writable paths are sign is_waxed and container Items");
  const sign = block.getComponent("minecraft:sign");
  if (!sign) return fail("block NBT store target is not a sign");
  return value => { sign.setWaxed(Number(value.value) !== 0); return saved; };
};

/** The length of the `Items` that `virtual` below gives, false where it leaves out the list of an empty container (#1876). */
function countItems(dimension: string, position: Position): number | false | undefined {
  const block = at(dimension, position);
  const container = block && block.typeId !== bookshelfType ? itemContainer(block) : undefined;
  if (!container || awaitsLoot(block!)) return;
  const count = container.size - container.emptySlotsCount;
  return count || !omitsEmptyItems(block!) ? count : false;
}

export function blockNbt(itemIds: ReadonlyMap<string, string>) {
  const {entry, stackFor} = stackEditor(itemIds, "block");
  /** An entry with the components that can be read but not written back. */
  function readEntry(stack: ItemStack, slot?: number): NbtCompound {
    const item = entry(stack, slot), book = writtenBookContent(stack);
    if (!book) return item;
    const components = child(item, "components");
    if (components?.type === "compound") components.value.set("minecraft:written_book_content", book);
    else item.value.set("components", nbt.compound({"minecraft:written_book_content": book}));
    return item;
  }

  /** The optional position adds coordinates to Java block entity queries that expose them. */
  function virtual(block: Block, position?: Position, editing = false): NbtCompound | undefined {
    const load = loadBlockRoot(block);
    if (load) {
      if (position) for (const [axis, key] of ["x", "y", "z"].entries()) load.value.set(key, nbt.int(position[axis]!));
      return load;
    }
    const part = movingPart(block);
    if (part || isMovingType(block.typeId)) {
      const root = part ? movingPartRoot(block, part) : movingPistonRoot(block);
      if (position) for (const [axis, key] of ["x", "y", "z"].entries()) root.value.set(key, nbt.int(position[axis]!));
      return root;
    }
    const shelf = block.typeId === bookshelfType;
    const books = shelf ? bookshelfItems(block) : undefined;
    if (shelf && !books) return;
    const sign = block.getComponent("minecraft:sign");
    const slots = shelf ? undefined : javaSlots(block);
    const pot = block.typeId === potType;
    if (!books && !sign && !slots && !pot && !withoutItems.has(block.typeId)) return;
    const root = nbt.compound({});
    if (position) for (const [axis, key] of ["x", "y", "z"].entries()) root.value.set(key, nbt.int(position[axis]!));
    if (sign) for (const [key, value] of signRoot(block, sign).value) root.value.set(key, value);
    if (books) root.value.set("Items", nbt.list("compound", books));
    if (pot) {
      const stack = potItem(block);
      if (stack) root.value.set("item", readEntry(stack));
    }
    const waiting = !!slots && awaitsLoot(block);
    if (slots) {
      const items: NbtTag[] = [];
      for (let slot = 0; slot < slots.size && !waiting; slot++) {
        const stack = slots.get(slot);
        if (stack) items.push(editing ? entry(stack, slot) : readEntry(stack, slot));
      }
      if (!waiting && (items.length || !omitsEmptyItems(block))) root.value.set("Items", nbt.list("compound", items));
      const lock = containerLock(block);
      if (lock) root.value.set(...lock);
    }
    return root;
  }

  /** The `item` of a pot can only be taken away (#1921). As in Java, a pot drops the other keys that are written. */
  function editPot(block: Block, position: Position, change: (root: NbtCompound) => ExecutionResult): ExecutionResult {
    const root = virtual(block, position)!, before = child(root, "item"), old = before && copyNbt(before);
    const result = change(root);
    if (!result.success) return result;
    const after = child(root, "item");
    if (after?.type === "compound" && after.value.size) return old && equalNbt(old, after) ? result : unsupported("a decorated pot can only be emptied");
    if (old) emptyPot(block);
    return result;
  }

  function edit(dimension: string, position: Position, change: (root: NbtCompound) => ExecutionResult, format: TextFormat, blocks?: ItemBlocks, resolve?: SignLineResolver): ExecutionResult {
    const block = at(dimension, position);
    if (block?.typeId === loadBlockType) return editLoadBlock(block, change);
    const sign = block?.getComponent("minecraft:sign");
    if (block && sign) return editSign(block, sign, position, change, resolve);
    if (block?.typeId === potType) return editPot(block, position, change);
    const slots = block && javaSlots(block);
    if (!slots) return fail("the target block is not loaded or exposes no single container to the Script API");
    const root = virtual(block, position, true)!;
    const before = new Map<number, NbtTag>();
    const listed = child(root, "Items");
    for (const tag of listed?.type === "list" ? listed.value : []) before.set(numeric(child(tag, "Slot"))!, copyNbt(tag));
    const result = change(root);
    if (!result.success) return result;
    // Checked before the container changes: a lock the pack cannot compare throws here.
    const saveLock = setContainerLock(block, root, format === "json", itemIds);

    // Java's table wins over written items, which are lost (docs/findings, #1199).
    if (awaitsLoot(block)) { saveLock(); return result; }

    const after = child(root, "Items");
    const next = new Map<number, NbtCompound>();
    for (const tag of after?.type === "list" ? after.value : []) {
      if (tag.type !== "compound") continue;
      const slot = (numeric(child(tag, "Slot")) ?? 0) & 255;
      if (slot < slots.size && child(tag, "id")?.type === "string") next.set(slot, tag);
    }
    // Build every stack before touching the container, so that an unsupported item changes nothing.
    const changes: {slot: number; stack: ItemStack | undefined; old: ItemStack | undefined}[] = [];
    for (let slot = 0; slot < slots.size; slot++) {
      const tag = next.get(slot), old = before.get(slot);
      if (!tag && !old) continue;
      if (tag && old && nbtOrigin(tag) === nbtOrigin(old) && equalNbt(tag, old)) continue;
      changes.push({slot, stack: tag && stackFor(tag, format === "json", blocks), old: old && nbtOrigin(old) as ItemStack});
    }
    const done: typeof changes = [];
    try {
      for (const item of changes) {
        slots.set(item.slot, item.stack);
        done.push(item);
      }
    } catch (error) {
      for (const {slot, old} of done.reverse()) slots.set(slot, old);
      throw error;
    }
    saveLock();
    return result;
  }

  function place(dimension: string, position: Position, placement: ContainerPlacement, format: TextFormat): ExecutionResult {
    const block = at(dimension, position);
    if (!block) return fail("block position not loaded");
    if (placement.mode === "keep" && !block.isAir) return fail("could not set the block");
    const written = child(placement.nbt, "Items");
    const items = nbt.list("compound", written?.type === "list" ? written.value : []);
    const key = locksByName() ? "Lock" : "lock", lock = child(placement.nbt, key);
    // The converter reports a lock that cannot be compared and the container stays open.
    const locked = lock && (key === "Lock" || isComparableLock(lock, format === "json", itemIds)) ? lock : undefined;
    const fill = (root: NbtCompound): ExecutionResult => {
      root.value.set("Items", items);
      if (locked) root.value.set(key, locked); else root.value.delete(key);
      return saved;
    };
    if (placement.mode === "replace" && block.matches(placement.id, placement.states)) {
      if (block.isWaterlogged) {
        // For Java this is another state (#2262).
        block.setWaterlogged(false);
        forgetSavedLoot(dimension, block.location);
        return edit(dimension, position, fill, format, placement.bedrockBlocks);
      }
      // Up to 1.21.4, the last version with JSON text, Java leaves the data of an equal state as it is (poc/container-lock).
      if (format === "json") return fail("could not set the block");
      // Java reloads the block entity of an equal state and succeeds when that changed its data.
      const before = virtual(block);
      forgetSavedLoot(dimension, block.location);
      const filled = edit(dimension, position, fill, format, placement.bedrockBlocks);
      if (!filled.success) return filled;
      const after = virtual(block);
      return before && after && equalNbt(before, after) ? fail("could not set the block") : saved;
    }
    // Bedrock's `setblock` empties both halves of a large chest when it replaces one. Java keeps the other half.
    const container = placement.mode === "replace" ? block.getComponent("minecraft:inventory")?.container : undefined;
    const half = container && container.size > 27 ? singleContainer(container, block) : undefined;
    if (half) {
      half.clearAll();
      block.setType("minecraft:air");
    }
    const states = Object.entries(placement.states).map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`);
    const command = `setblock ${position.join(" ")} ${placement.id}${states.length ? ` [${states.join(",")}]` : ""} ${placement.mode}`;
    if (dimensionOf(bedrockDimension(dimension)).runCommand(command).successCount === 0) return fail("could not set the block");
    if (block.isWaterlogged) block.setWaterlogged(false);
    forgetHalves();
    forgetSavedLoot(dimension, block.location);
    return edit(dimension, position, fill, format, placement.bedrockBlocks);
  }

  return {virtual, edit, place, count: countItems, read: (dimension: string, position: Position): BlockNbtRead => {
    const block = at(dimension, position);
    try { return block && virtual(block, position); } catch (error) {
      if (error instanceof UnreadableCopy || error instanceof UnreadableMovingBlock) return fail(error.message);
      throw error;
    }
  }};
}
