import { ItemStack, system, world, type Container, type Dimension, type Entity, type Player, type Vector3 } from "@minecraft/server";
import { loadSpec, serializeStorage, type RuntimeState, type StackSpec, type StoredSpec } from "@je2be/core/host";
import { bannerId } from "./banners.ts";
import { writeItemStack } from "./dropped-item.ts";
import { buildStack } from "./item-command.ts";
import { itemLore, storedItemComponents } from "./item-nbt.ts";

// The equipment of armor stands and mobs (#1166, poc/stand-equipment). Bedrock writes it with `replaceitem`, which takes an ID, a count
// and damage, and answers only whether a slot holds such an item. So the entity keeps the whole stack in a property, as long as the
// slot still holds its plain copy, and the copy becomes the whole stack again when it leaves the entity.

const property = "je2be:equipment";
const stand = "minecraft:armor_stand";
/** By `slot.armor.head` and so on. */
type Records = Record<string, StoredSpec>;
interface Known {text: string; records: Records; stacks: Map<string, ItemStack>}
const known = new Map<string, Known>();

/** The stack of a spec with a Bedrock ID. */
export function storedStack(stored: StoredSpec): ItemStack {
  const stack = buildStack(loadSpec(stored), id => id);
  if (stored.amount > stack.maxAmount) throw Error(`count ${stored.amount} exceeds the Bedrock stack size of ${stored.id}`);
  if (stack.amount !== stored.amount) stack.amount = stored.amount;
  return stack;
}

const damageOf = (stack: ItemStack): number => stack.getComponent("minecraft:durability")?.damage ?? 0;

/** What `storedStack` needs to make an equal stack, or undefined when it could not. */
export function specOf(stack: ItemStack): StoredSpec | undefined {
  if (stack.getComponent("minecraft:book") || stack.getComponent("minecraft:dyeable")?.color || stack.getComponent("minecraft:inventory")?.container.firstItem()) return;
  if (bannerId(stack) !== undefined) return stack.isStackableWith(new ItemStack(stack.typeId)) ? {id: stack.typeId, amount: stack.amount} : undefined;
  const enchantments = stack.getComponent("minecraft:enchantable")?.getEnchantments() ?? [], potion = stack.getComponent("minecraft:potion")?.potionEffectType.id;
  const lore = itemLore(stack), components = storedItemComponents(stack), damage = damageOf(stack), breaks = stack.getCanDestroy(), places = stack.getCanPlaceOn();
  const stored: StoredSpec = {
    id: stack.typeId, amount: stack.amount,
    ...(stack.nameTag !== undefined && {name: stack.nameTag}),
    // A translated line is raw text, which the stack takes back as it is.
    ...(lore.length && {lore: lore as StackSpec["lore"] & {}}),
    ...(enchantments.length && {enchantments: enchantments.map(({type, level}): [string, number] => [type.id, level])}),
    ...(damage && {damage}), ...(stack.getComponent("minecraft:durability")?.unbreakable && {unbreakable: true as const}),
    ...(breaks.length && {canBreak: breaks}), ...(places.length && {canPlaceOn: places}),
    ...(potion !== undefined && potion !== "None" && {potion}),
    ...(components.value.size && {components: serializeStorage(components)}),
  };
  return stack.isStackable && !storedStack(stored).isStackableWith(stack) ? undefined : stored;
}
/** Whether a plain `replaceitem` makes the same stack. */
const isPlain = ({id: _id, amount: _amount, damage: _damage, ...rest}: StoredSpec): boolean => !Object.keys(rest).length;

function recordsOf(entity: Entity): Known | undefined {
  const text = entity.getDynamicProperty(property);
  if (typeof text !== "string") { known.delete(entity.id); return; }
  let found = known.get(entity.id);
  if (found?.text !== text) known.set(entity.id, found = {text, records: JSON.parse(text) as Records, stacks: new Map()});
  return found;
}

/** Note what a slot holds from now on. Without a stack, or with one that the runtime cannot make again, nothing is known of it. */
export function noteWorn(entity: Entity, slot: string, stored: StoredSpec | undefined): void {
  const records = {...recordsOf(entity)?.records};
  if (!stored && !records[slot]) return;
  delete records[slot];
  if (stored) records[slot] = stored;
  entity.setDynamicProperty(property, Object.keys(records).length ? JSON.stringify(records) : undefined);
}

const holds = (entity: Entity, slot: string, {id, amount}: StoredSpec, damage?: number): boolean =>
  !!entity.runCommand(`testfor @s[hasitem={item=${id},location=${slot},quantity=${amount}${damage === undefined ? "" : `,data=${damage}`}}]`).successCount;

const maxDamages = new Map<string, number>();
/** 0 for an item that does not wear out. */
function maxDamage(id: string): number {
  let max = maxDamages.get(id);
  if (max === undefined) {
    // The component is gone as soon as nothing holds its stack, even within one expression.
    const stack = new ItemStack(id);
    maxDamages.set(id, max = stack.getComponent("minecraft:durability")?.maxDurability ?? 0);
  }
  return max;
}

/** Whether the slot still holds the copy of a record, which then gets the damage that a mob's armor took since. */
function still(entity: Entity, slot: string, stored: StoredSpec): StoredSpec | undefined {
  const max = maxDamage(stored.id);
  if (!max) return holds(entity, slot, stored) ? stored : undefined;
  const before = stored.damage ?? 0;
  if (holds(entity, slot, stored, before)) return stored;
  // Nothing wears out on an armor stand.
  if (entity.typeId === stand || !holds(entity, slot, stored)) return;
  for (let damage = before + 1; damage < max; damage++) if (holds(entity, slot, stored, damage)) {
    const worn = {...stored, damage};
    noteWorn(entity, slot, worn);
    return worn;
  }
}

/** The stack in a slot, while it is one that the runtime put there. */
export function wornStack(entity: Entity, slot: string): ItemStack | undefined {
  const stored = recordsOf(entity)?.records[slot], now = stored && still(entity, slot, stored);
  if (!now) return;
  const {stacks} = recordsOf(entity)!;
  let stack = stacks.get(slot);
  if (!stack) stacks.set(slot, stack = storedStack(now));
  return stack.clone();
}

// ---- Leaving the entity ----

/** The first plain copy of a stack in the inventory becomes the whole stack. */
function giveBack(player: Player, stored: StoredSpec): void {
  const container: Container | undefined = player.getComponent("minecraft:inventory")?.container;
  if (!container) return;
  for (const slot of [player.selectedSlotIndex, ...Array.from({length: container.size}, (_, index) => index)]) {
    const stack = container.getItem(slot), found = stack && stack.typeId === stored.id && damageOf(stack) === (stored.damage ?? 0) ? specOf(stack) : undefined;
    if (!stack || !found || !isPlain(found) || found.amount < stored.amount) continue;
    const whole = storedStack(stored), left = stack.amount - stored.amount;
    container.setItem(slot, whole);
    if (!left) return;
    stack.amount = left;
    const rest = container.addItem(stack);
    if (rest) player.dimension.spawnItem(rest, player.location);
    return;
  }
}

/** A player clicked an armor stand with `held` in the hand. Bedrock has moved the items already. */
export function settleClick(player: Player, target: Entity, held: ItemStack | undefined): void {
  if (target.typeId !== stand || !target.isValid) return;
  const offered = held && specOf(held), records = {...recordsOf(target)?.records};
  const hand = player.getComponent("minecraft:inventory")?.container.getItem(player.selectedSlotIndex), now = hand && specOf(hand);
  for (const [slot, stored] of Object.entries(records)) {
    // A swap for an item that looks the same to `hasitem` shows only in the hand.
    const swapped = offered && now && offered.id === stored.id && (offered.damage ?? 0) === (stored.damage ?? 0) && !isPlain(offered) && isPlain(now) && now.id === stored.id;
    if (!swapped && still(target, slot, stored)) continue;
    noteWorn(target, slot, undefined);
    if (!isPlain(stored)) giveBack(player, stored);
  }
  if (!held) return;
  // Bedrock puts one item of a stack.
  const placed = offered && {...offered, amount: 1}, left = recordsOf(target)?.records ?? {};
  for (const slot of wornSlots) {
    if (!left[slot] && holds(target, slot, {id: held.typeId, amount: 1}, held.getComponent("minecraft:durability") ? damageOf(held) : undefined)) noteWorn(target, slot, placed);
  }
}
export const wornSlots = ["slot.armor.head", "slot.armor.chest", "slot.armor.legs", "slot.armor.feet", "slot.weapon.mainhand", "slot.weapon.offhand"];

/** What entities wore that went away in this tick. Bedrock drops their items before the tick ends. */
let gone: {items: StoredSpec[]; dimension: Dimension; at: Vector3; tick: number}[] = [];

function dropped(item: Entity, scores: RuntimeState["scores"]): void {
  const stack = item.getComponent("minecraft:item")?.itemStack;
  if (!stack) return;
  const {x, y, z} = item.location;
  for (const {items, dimension, at} of gone) {
    if (dimension.id !== item.dimension.id || Math.hypot(x - at.x, y - at.y, z - at.z) > 3) continue;
    const same = items.filter(({id}) => id === stack.typeId), stored = same.find(({damage = 0}) => damage === damageOf(stack)) ?? same[0];
    const found = stored && specOf(stack);
    if (!stored || !found || !isPlain(found)) continue;
    items.splice(items.indexOf(stored), 1);
    if (isPlain(stored)) return;
    const whole = storedStack({...stored, amount: stack.amount}), durability = whole.getComponent("minecraft:durability");
    // Both editions change the damage of what a mob drops.
    if (durability) durability.damage = damageOf(stack);
    writeItemStack(item, whole, scores);
    return;
  }
}

export function trackWornItems(scores: () => RuntimeState["scores"] | undefined): void {
  const safely = (run: () => void) => { try { run(); } catch (error) { console.warn(`[je2be] equipment: ${error}`); } };
  world.afterEvents.playerInteractWithEntity.subscribe(({player, target, beforeItemStack}) => safely(() => settleClick(player, target, beforeItemStack)));
  world.beforeEvents.entityRemove.subscribe(({removedEntity: entity}) => safely(() => {
    const items = Object.values(recordsOf(entity)?.records ?? {});
    gone = gone.filter(({tick}) => tick === system.currentTick);
    if (items.some(stored => !isPlain(stored))) gone.push({items, dimension: entity.dimension, at: {...entity.location}, tick: system.currentTick});
  }));
  world.afterEvents.entitySpawn.subscribe(({entity}) => {
    if (!gone.length || !entity.isValid || entity.typeId !== "minecraft:item") return;
    gone = gone.filter(({tick}) => tick === system.currentTick);
    const board = scores();
    if (board) safely(() => dropped(entity, board));
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { known.delete(removedEntityId); });
}
