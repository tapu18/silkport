import { BlockPermutation, GameMode, ItemStack, StructureSaveMode, system, world, type Block, type Container, type Dimension, type Entity, type Vector3 } from "@minecraft/server";
import { bannerData, bannerLook, deserializeStorage, equalNbt, filledMap, frameAngles, frameCenter, frameStructureId, frameSupport, mapLook, mapNumber, patternsKey, plainFrameItem, type FrameSpec, type NbtTag, type Position, type SavedFrame } from "@je2be/core/host";
import { javaLocation, settleAbovePlates } from "./above-plates.ts";
import { bannerId, bannerStack } from "./banners.ts";
import { buildStack } from "./item-command.ts";
import { storedItemComponents } from "./item-nbt.ts";

// Item frames that `summon` created (#1222, poc/item-frame). Bedrock's frame is a block. A script can read only the type of the
// item in it, so an entity in the same block carries the tags and scores and keeps the whole stack in its one slot. The block
// decides whether there is an item, because players put it in and take it out there.

const property = "je2be:frame";
const types = new Set(["je2be:item_frame", "je2be:glow_item_frame"]);
export const isFrame = (entity: Entity): boolean => types.has(entity.typeId);

interface Frame {
  facing: number; glow: boolean; block: Position; dimension: string;
  /** Whether the frame has its Bedrock block. Java allows another block in its place, and a frame that nothing holds for a while. */
  shown: boolean;
  /** Java's `ItemRotation` when the frame was summoned or converted. Scripts cannot see that a player turned the item. */
  turned?: number;
  /** Java's `Fixed`: only players in creative mode change the frame, and it needs nothing that holds it (#1848). */
  fixed?: true;
}
interface Tracked extends Frame { /** What a player holds while clicking the empty frame, with its whole amount. */ offered?: ItemStack; /** How many checks in a row found nothing that holds the frame. */ loose?: number; /** The structure with the block of a filled fixed frame, and the kind of its item. */ copy?: {id: string; item: string}; /** What Bedrock dropped from a fixed frame, but no event has told of yet. */ owed?: {kinds: string[]; tick: number} }
const frames = new Map<string, Tracked>();
export const hasFrames = (): boolean => frames.size > 0;
function forget(id: string): void {
  const copy = frames.get(id)?.copy;
  frames.delete(id);
  // Events before a removal allow no change of the world.
  if (copy) system.run(() => { world.structureManager.delete(copy.id); });
}

const vector = ([x, y, z]: Readonly<Position>): Vector3 => ({x, y, z});
const blockOf = ({x, y, z}: Vector3): Position => [Math.floor(x), Math.floor(y), Math.floor(z)];
const blockType = (glow: boolean) => glow ? "minecraft:glow_frame" : "minecraft:frame";
const empty = ({glow, facing}: Frame) => BlockPermutation.resolve(blockType(glow), {facing_direction: facing});

function save(entity: Entity, {facing, glow, block, dimension, shown, turned, fixed}: Frame): void {
  entity.setDynamicProperty(property, JSON.stringify({facing, glow, block, dimension, shown, ...(turned && {turned}), ...(fixed && {fixed})}));
}
function stateOf(entity: Entity): Tracked | undefined {
  const known = frames.get(entity.id), saved = known || !isFrame(entity) ? undefined : entity.getDynamicProperty(property);
  if (typeof saved !== "string") return known;
  const frame = JSON.parse(saved) as Tracked;
  frames.set(entity.id, frame);
  return frame;
}
function slotOf(entity: Entity): Container {
  const slot = entity.getComponent("minecraft:inventory")?.container;
  if (!slot) throw Error("the item frame has no slot");
  return slot;
}
/** Whether something holds the frame, or undefined while that chunk is not loaded. */
function held({block, dimension, facing}: Pick<Frame, "block" | "dimension" | "facing">): boolean | undefined {
  const support = world.getDimension(dimension).getBlock(vector(frameSupport(block, facing)));
  return support && !support.isAir && !support.isLiquid;
}
/** The frame's own block, or undefined while its chunk is not loaded or another block is there. */
function ownBlock(frame: Frame): Block | undefined {
  const block = frame.shown ? world.getDimension(frame.dimension).getBlock(vector(frame.block)) : undefined;
  return block?.typeId === blockType(frame.glow) ? block : undefined;
}
/** Bedrock's ID, or the Java ID of a banner, whose colors share one Bedrock ID (#1468). */
const kindOf = (stack: ItemStack): string => bannerId(stack) ?? stack.typeId;
/** The kind of the item in a frame block. An empty frame answers with itself, and so does a frame in a frame. */
function visibleItem(block: Block): string | undefined {
  const stack = block.getItemStack(1, true);
  return stack && stack.typeId !== block.typeId ? kindOf(stack) : undefined;
}
/** Names the structure for a stack without the NBT of a command: the kind, and the patterns of a banner or the number of a map. */
function lookOf(stack: ItemStack): NbtTag {
  const banner = bannerId(stack), map = stack.typeId === filledMap ? mapNumber(filledMap, storedItemComponents(stack)) : undefined;
  if (map !== undefined) return mapLook(map);
  return banner === undefined ? plainFrameItem(stack.typeId) : bannerLook(banner, storedItemComponents(stack).value.get(patternsKey));
}

/** The structure that shows an item. `item` is its NBT as a command names it, or `plainFrameItem`. */
function structureOf({glow, turned = 0}: Pick<Frame, "glow" | "turned">, item: NbtTag): string | undefined {
  // Only a macro can summon a frame whose rotation the converter did not see.
  return [turned, 0].map(turn => frameStructureId(glow, turn, item)).find(id => world.structureManager.get(id));
}
function show(frame: Frame, structure: string): void {
  const dimension = world.getDimension(frame.dimension), at = vector(frame.block);
  world.structureManager.place(structure, dimension, at);
  // The structure faces up. The block keeps its item while the type stays.
  const block = dimension.getBlock(at)!;
  block.setPermutation(block.permutation.withState("facing_direction", frame.facing));
}

/** Keep a copy of the block of a fixed frame, because no script can stop the hit that takes the item out (poc/item-frame/guard.servers.test.ts). */
function copyFixed(entity: Entity, frame: Tracked): void {
  if (!frame.fixed) return;
  const block = ownBlock(frame), item = block && visibleItem(block), id = `je2be:fixed_frame_${entity.id}`;
  delete frame.copy;
  // Also after a reload of the scripts, which forgets the copies that the world still has.
  world.structureManager.delete(id);
  if (!block || item === undefined) return;
  world.structureManager.createFromWorld(id, block.dimension, block.location, block.location, {includeEntities: false, saveMode: StructureSaveMode.Memory});
  frame.copy = {id, item};
}

/** Items that appeared in the last ticks, and where. A fixed frame takes back what Bedrock dropped from it. */
let drops: {item: Entity; kind: string; at: Vector3; tick: number}[] = [];
const near = (entity: Entity, item: Entity, {x, y, z}: Vector3) =>
  item.dimension.id === entity.dimension.id && Math.hypot(x - entity.location.x, y - entity.location.y, z - entity.location.z) < 1.5;
/** Remove what Bedrock dropped from a frame that Java leaves alone. The events of this tick's items may come only after this. */
function takeDrops(entity: Entity, frame: Tracked, kinds: readonly (string | undefined)[], ticks: number): void {
  const left = kinds.filter(kind => kind !== undefined);
  drops = drops.filter(({item, kind, at, tick}) => {
    const found = left.indexOf(kind);
    if (found < 0 || tick < system.currentTick - ticks || !item.isValid || !near(entity, item, at)) return true;
    left.splice(found, 1);
    item.remove();
    return false;
  });
  if (left.length) frame.owed = {kinds: left, tick: system.currentTick};
}
function appeared(item: Entity): void {
  const stack = item.getComponent("minecraft:item")?.itemStack, at = item.location, tick = system.currentTick;
  if (!stack) return;
  const kind = kindOf(stack);
  for (const [id, {owed}] of frames) {
    const found = owed && tick <= owed.tick + 1 ? owed.kinds.indexOf(kind) : -1, entity = found < 0 ? undefined : world.getEntity(id);
    if (!entity?.isValid || !near(entity, item, at)) continue;
    owed!.kinds.splice(found, 1);
    item.remove();
    return;
  }
  drops = drops.filter(drop => drop.tick >= tick - checkInterval - 1);
  drops.push({item, kind, at, tick});
}

/** Put back the item that a hit took out of a fixed frame in the last ticks. */
function refillFixed(entity: Entity, frame: Tracked, ticks: number): void {
  const block = ownBlock(frame);
  if (!frame.copy || !block || visibleItem(block)) return;
  world.structureManager.place(frame.copy.id, block.dimension, block.location);
  takeDrops(entity, frame, [frame.copy.item], ticks);
}

export function spawnFrame(dimension: Dimension, position: Position, type: string, spec: FrameSpec, stack: ItemStack | undefined): Entity {
  const {facing, glow, turned, fixed, shown} = spec, at = blockOf(vector(position)), block = dimension.getBlock(vector(at));
  if (!block) throw Error(`the block of the item frame at ${at.join(" ")} is not loaded`);
  const structure = shown && structureOf(spec, shown.item);
  if (shown && !structure) throw Error(`no structure shows the item ${shown.stack.id} in a frame`);
  const entity = dimension.spawnEntity(type as "minecraft:pig", vector(frameCenter(at, facing)));
  try {
    const place = {facing, glow, turned, ...(fixed && {fixed}), block: at, dimension: dimension.id}, supported = held(place) !== false;
    const frame: Tracked = {...place, shown: block.isAir && supported};
    if (stack) slotOf(entity).setItem(0, stack);
    if (!frame.shown) console.warn(`[je2be] the item frame at ${at.join(" ")} is not visible: ${supported ? `${block.typeId} is in its place` : "nothing holds it"}`);
    else if (structure) show(frame, structure);
    else block.setPermutation(empty(frame));
    const [yaw] = frameAngles[facing]!;
    entity.setRotation({x: 0, y: yaw});
    save(entity, frame);
    frames.set(entity.id, frame);
    copyFixed(entity, frame);
    settleAbovePlates(entity);
    return entity;
  } catch (error) { entity.remove(); throw error; }
}

/** Give a frame that the converter left as a block the entity that commands select (#1416). */
export function attachFrame(dimension: Dimension, position: Vector3, type: string, {facing, turned, fixed, item}: SavedFrame, attempt: (field: string, run: () => void) => void): Entity {
  const at = blockOf(position), glow = type === "je2be:glow_item_frame", block = dimension.getBlock(vector(at));
  if (!block) throw Error(`the block of the item frame at ${at.join(" ")} is not loaded`);
  const entity = dimension.spawnEntity(type as "minecraft:pig", vector(frameCenter(at, facing)));
  // Java allows several frames, or a frame and another block, in one place. Bedrock shows one of them.
  const shown = block.typeId === blockType(glow) && block.permutation.getState("facing_direction") === facing && !frameAt(block);
  const frame: Tracked = {facing, glow, block: at, dimension: dimension.id, shown, ...(turned && {turned}), ...(fixed && {fixed})};
  if (!shown) console.warn(`[je2be] the saved item frame at ${at.join(" ")} is not visible: ${block.typeId} is in its place`);
  save(entity, frame);
  frames.set(entity.id, frame);
  entity.setRotation({x: 0, y: frameAngles[facing]![0]});
  settleAbovePlates(entity);
  if (fixed) attempt("Fixed", () => copyFixed(entity, frame));
  if (item) attempt("Item", () => {
    const {components, ...spec} = item, stored = components === undefined ? undefined : deserializeStorage(components);
    slotOf(entity).setItem(0, buildStack({...spec, ...(stored?.type === "compound" && {compared: stored})}, id => id));
  });
  return entity;
}

/** A frame takes one item. The event before the click cannot change a stack, so its copy still has the whole amount. */
function one(stack: ItemStack | undefined): ItemStack | undefined {
  const taken = stack?.clone();
  if (taken) taken.amount = 1;
  return taken;
}

/** Java's `Item` of a frame. */
export function frameItem(entity: Entity): ItemStack | undefined {
  const frame = stateOf(entity), kept = slotOf(entity).getItem(0), block = frame && ownBlock(frame);
  if (!block) return kept;
  const visible = visibleItem(block);
  if (visible === undefined) return;
  return [one(frame.offered), kept].find(stack => stack && kindOf(stack) === visible) ?? (bannerData(visible) === undefined ? new ItemStack(visible) : bannerStack(visible));
}

/** Take the item out without dropping it. False for an empty frame. */
export function emptyFrame(entity: Entity): boolean {
  if (!frameItem(entity)) return false;
  const frame = stateOf(entity), block = frame && ownBlock(frame);
  slotOf(entity).setItem(0);
  if (block) {
    // The block keeps its item while the type stays.
    block.setType("minecraft:air");
    block.setPermutation(empty(frame));
    copyFixed(entity, frame);
  }
  return true;
}

/**
 * Java's `Item` write (#1417). `named` is the item as the command names it, which the converter made a structure for. Without one,
 * the block shows the plain type, or the patterns of a banner or the map that a command names, and the entity keeps the rest. Fails before
 * any change when no structure shows the type.
 */
export function fillFrame(entity: Entity, stack: ItemStack | undefined, named?: NbtTag): void {
  if (!stack) { emptyFrame(entity); return; }
  const frame = stateOf(entity), block = frame && ownBlock(frame), kept = one(stack)!;
  if (block) {
    const structure = named && structureOf(frame, named);
    if (structure) show(frame, structure);
    else if (visibleItem(block) !== kindOf(kept) || !equalNbt(lookOf(frameItem(entity)!), lookOf(kept))) {
      const plain = structureOf(frame, lookOf(kept)) ?? structureOf(frame, plainFrameItem(kindOf(kept)));
      if (!plain) throw Error(`unsupported item frame: no command or loot table names ${kept.typeId}, so no structure can show it`);
      show(frame, plain);
    }
    delete frame.offered;
    copyFixed(entity, frame);
  }
  slotOf(entity).setItem(0, kept);
}

/** Java removes a killed frame without drops. */
export function removeFrame(entity: Entity): void {
  const frame = stateOf(entity);
  if (frame) ownBlock(frame)?.setType("minecraft:air");
  forget(entity.id);
  entity.remove();
}

/** Java moves a frame to the block that contains the destination, and centers it there again. */
export function settleFrame(entity: Entity): void {
  const frame = isFrame(entity) ? stateOf(entity) : undefined;
  if (!frame) return;
  const {dimension} = entity, block = blockOf(entity.location), center = vector(frameCenter(block, frame.facing));
  if (block.some((n, axis) => n !== frame.block[axis]) || dimension.id !== frame.dimension) {
    // Without its block, the frame has only the stack in its slot.
    slotOf(entity).setItem(0, frameItem(entity));
    const from = ownBlock(frame), to = dimension.getBlock(vector(block));
    const copy = from && world.structureManager.createFromWorld("je2be:moved_frame", from.dimension, from.location, from.location, {includeEntities: false, saveMode: StructureSaveMode.Memory});
    from?.setType("minecraft:air");
    const shown = !!copy && to?.isAir === true && held({block, dimension: dimension.id, facing: frame.facing}) !== false;
    if (shown) world.structureManager.place(copy, dimension, vector(block));
    if (copy) world.structureManager.delete(copy);
    Object.assign(frame, {block, dimension: dimension.id, shown});
    save(entity, frame);
  }
  const {x, y, z} = javaLocation(entity);
  if (x !== center.x || y !== center.y || z !== center.z) entity.teleport(center);
  settleAbovePlates(entity);
}

/** A native `tp` with a selector does not tell which entities it moved. */
export function settleFrames(): void {
  for (const id of [...frames.keys()]) {
    const entity = world.getEntity(id);
    if (entity?.isValid) settleFrame(entity);
  }
}

export function frameRotation(entity: Entity): {x: number; y: number} | undefined {
  const frame = isFrame(entity) ? stateOf(entity) : undefined;
  if (!frame) return;
  const [y, x] = frameAngles[frame.facing]!;
  return {x, y};
}

function frameAt(block: Block): [Entity, Tracked] | undefined {
  const {x, y, z} = block.location;
  for (const [id, frame] of frames) {
    if (!frame.shown || frame.dimension !== block.dimension.id || frame.block[0] !== x || frame.block[1] !== y || frame.block[2] !== z) continue;
    const entity = world.getEntity(id);
    if (entity?.isValid) return [entity, frame];
  }
}

function dropFrame({dimension, location}: Entity, {glow}: Frame, item: ItemStack | undefined): void {
  for (const stack of [new ItemStack(blockType(glow)), ...item ? [item] : []]) dimension.spawnItem(stack, location);
}

/** Java keeps a fixed frame that nothing holds, and through explosions. Bedrock's block comes back only while something holds it. */
function loseFixed(entity: Entity, frame: Tracked): void {
  const block = world.getDimension(frame.dimension).getBlock(vector(frame.block));
  if (!block) return;
  takeDrops(entity, frame, [blockType(frame.glow), frame.copy?.item], checkInterval + 1);
  if (block.isAir && held(frame)) {
    if (frame.copy) world.structureManager.place(frame.copy.id, block.dimension, block.location);
    else block.setPermutation(empty(frame));
    return;
  }
  frame.shown = false;
  save(entity, frame);
}

/** Java's explosions break every frame they damage, farther away than Bedrock's break the block (#1742). */
function explodeFrame(entity: Entity): void {
  const frame = entity.isValid ? stateOf(entity) : undefined;
  if (!frame) return;
  if (frame.fixed) {
    if (frame.shown && !ownBlock(frame)) loseFixed(entity, frame);
    return;
  }
  // Bedrock has dropped the block that the explosion broke, and its item.
  if (!frame.shown || ownBlock(frame)) dropFrame(entity, frame, frameItem(entity));
  removeFrame(entity);
}

/** Java looks at what holds a frame every 100 ticks. */
const checkInterval = 20, looseChecks = 5;

function checkFrame(id: string, frame: Tracked): void {
  const entity = world.getEntity(id);
  if (!entity?.isValid) return;
  if (ownBlock(frame)) {
    // The first check after the world was loaded makes the copy.
    if (frame.fixed && !frame.copy) copyFixed(entity, frame);
    else if (frame.fixed) refillFixed(entity, frame, checkInterval + 1);
    // Players also take the item out, and no event tells that.
    const slot = slotOf(entity), item = frameItem(entity), kept = slot.getItem(0);
    if ((item && kindOf(item)) !== (kept && kindOf(kept))) slot.setItem(0, item);
    return;
  }
  const dimension = world.getDimension(frame.dimension), supported = held(frame);
  if (!dimension.getBlock(vector(frame.block)) || supported === undefined) return;
  if (supported) {
    delete frame.loose;
    if (!frame.shown) return;
    // A command replaced the block. Java's frame stays, with its item.
    frame.shown = false;
    save(entity, frame);
    return;
  }
  if (frame.fixed) {
    if (frame.shown) loseFixed(entity, frame);
    return;
  }
  // Bedrock drops a frame block and its item at once, but knows nothing of a frame without a block.
  if (!frame.shown) {
    frame.loose = (frame.loose ?? 0) + 1;
    if (frame.loose < looseChecks) return;
    dropFrame(entity, frame, slotOf(entity).getItem(0));
  }
  forget(id);
  entity.remove();
}

export function trackFrames(): void {
  world.afterEvents.entityLoad.subscribe(({entity}) => { if (entity.isValid) stateOf(entity); });
  world.beforeEvents.entityRemove.subscribe(({removedEntity}) => { forget(removedEntity.id); });
  world.afterEvents.entitySpawn.subscribe(({entity}) => {
    if (frames.size && entity.isValid && entity.typeId === "minecraft:item") appeared(entity);
  });
  world.beforeEvents.entityHurt.subscribe(event => {
    const {hurtEntity, damageSource: {cause}} = event;
    if (!isFrame(hurtEntity) || cause !== "entityExplosion" && cause !== "blockExplosion") return;
    event.cancel = true;
    system.run(() => explodeFrame(hurtEntity));
  });
  world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    const {block, itemStack} = event, found = event.cancel ? undefined : frameAt(block);
    if (found?.[1].fixed) event.cancel = true;
    else if (found && itemStack && !visibleItem(block)) found[1].offered = itemStack.clone();
  });
  world.beforeEvents.playerBreakBlock.subscribe(event => {
    const [entity, frame] = (!event.cancel && frameAt(event.block)) || [];
    if (!entity || !frame?.fixed) return;
    // Java's players in creative mode remove the frame with its item at the first hit, Bedrock's only the item.
    event.cancel = true;
    if (event.player.getGameMode() === GameMode.Creative) system.run(() => { if (entity.isValid) removeFrame(entity); });
  });
  // The first hit in survival mode takes the item out without an event that can be cancelled.
  world.afterEvents.entityHitBlock.subscribe(({hitBlock}) => {
    const [entity, frame] = frameAt(hitBlock) ?? [];
    if (entity && frame?.fixed) refillFixed(entity, frame, 1);
  });
  // Scripts cannot see the name, the lore or the data of the item in the block, but this event has the whole stack.
  world.afterEvents.playerInteractWithBlock.subscribe(({block}) => {
    const [entity, frame] = frameAt(block) ?? [];
    if (!entity || !frame?.offered) return;
    if (visibleItem(block) === kindOf(frame.offered)) slotOf(entity).setItem(0, one(frame.offered));
    delete frame.offered;
  });
  const broken = ({block}: {block: Block}) => {
    const [entity] = frameAt(block) ?? [];
    if (!entity) return;
    forget(entity.id);
    entity.remove();
  };
  world.afterEvents.playerBreakBlock.subscribe(broken);
  // The damage to the entity tells that a fixed frame was in the explosion.
  world.afterEvents.blockExplode.subscribe(event => { if (!frameAt(event.block)?.[1].fixed) broken(event); });
  // One check costs about 30 µs, so a round over many saved frames is spread over its ticks (#1416).
  let round: [string, Tracked][] = [], next = 0;
  system.runInterval(() => {
    if (system.currentTick % checkInterval === 0) { round = [...frames]; next = 0; }
    for (const end = next + Math.ceil(round.length / checkInterval); next < Math.min(end, round.length); next++) {
      const [id, frame] = round[next]!;
      try { checkFrame(id, frame); } catch (error) { console.warn(`[je2be] item frame at ${frame.block.join(" ")}: ${error}`); }
    }
  }, 1);
}
