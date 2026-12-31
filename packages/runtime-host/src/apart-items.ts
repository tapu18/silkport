import { world, type Container, type Dimension, type Entity, type EquipmentSlot, type ItemStack, type Vector3 } from "@minecraft/server";
import { apartKey, joinLore, nbt, splitLore } from "@je2be/core/host";

// Java never merges a dropped item with `PickupDelay: 32767` or `Age: -32768`. Bedrock merges every two items with equal stacks
// within 0.7 blocks, whatever their entities hold (#2022, poc/item-merge). So the stack of such an item gets a mark of its own
// in the hidden part of its lore (lore-data.ts), which is taken off when the item is read, copied or picked up.

let marks = 0;
export const isMarked = (stack: ItemStack): boolean => stack.isStackable && splitLore(stack.getRawLore()).apart;

/** The stack without its mark. Changes the given stack. */
export function unmarked(stack: ItemStack): ItemStack {
  if (!stack.isStackable) return stack;
  const {lines, components, apart} = splitLore(stack.getRawLore());
  if (apart) stack.setLore(joinLore(lines, components));
  return stack;
}

/** The stack with a mark that no other stack has. Changes the given stack. Without room in the lore it stays as it is. */
export function marked(stack: ItemStack): ItemStack {
  if (!stack.isStackable) return stack;
  const {lines, components} = splitLore(stack.getRawLore());
  components.value.set(apartKey, nbt.string(`${Date.now().toString(36)}.${(marks++).toString(36)}`));
  let lore;
  try { lore = joinLore(lines, components); } catch { return unmarked(stack); }
  stack.setLore(lore);
  return stack;
}

/** The stack of a dropped item as Java has it. */
export function droppedStack(item: Entity): ItemStack | undefined {
  const stack = item.getComponent("minecraft:item")?.itemStack;
  return stack && unmarked(stack);
}

/** Take the marks off, and fill up equal stacks as the pickup would have done. */
function settleContainer(container: Container | undefined): void {
  if (!container) return;
  for (let slot = 0; slot < container.size; slot++) {
    const stack = container.getItem(slot);
    if (!stack || !isMarked(stack)) continue;
    unmarked(stack);
    let left = stack.amount;
    for (let other = 0; other < container.size && left > 0; other++) {
      const present = other === slot ? undefined : container.getItem(other);
      if (!present || present.amount >= present.maxAmount || !present.isStackableWith(stack)) continue;
      const moved = Math.min(left, present.maxAmount - present.amount);
      present.amount += moved;
      container.setItem(other, present);
      left -= moved;
    }
    if (left > 0) stack.amount = left;
    container.setItem(slot, left > 0 ? stack : undefined);
  }
}

const hands = ["Mainhand", "Offhand", "Head", "Chest", "Legs", "Feet"] as EquipmentSlot[];
function settleHolder(holder: Entity): void {
  settleContainer(holder.getComponent("minecraft:inventory")?.container);
  const gear = holder.getComponent("minecraft:equippable");
  if (gear) for (const slot of hands) {
    const stack = gear.getEquipment(slot);
    if (stack && isMarked(stack)) gear.setEquipment(slot, unmarked(stack));
  }
}

/** A hopper takes an item without an event. Call after a marked item left this place. */
export function settleHoppers(dimension: Dimension, {x, y, z}: Vector3): void {
  for (const height of [y, y - 1]) {
    if (height < dimension.heightRange.min || height >= dimension.heightRange.max) continue;
    const block = dimension.getBlock({x, y: height, z});
    if (block?.typeId === "minecraft:hopper") settleContainer(block.getComponent("minecraft:inventory")?.container);
  }
  for (const cart of dimension.getEntities({type: "minecraft:hopper_minecart", location: {x, y, z}, maxDistance: 2})) settleHolder(cart);
}

export function trackMarkedPickups(): void {
  world.afterEvents.entityItemPickup.subscribe(({entity, items}) => {
    let found = false;
    // BDS gives `items` as a list that `for...of` rejects.
    items.forEach(stack => { found ||= isMarked(stack); });
    if (found && entity.isValid) settleHolder(entity);
  });
}
