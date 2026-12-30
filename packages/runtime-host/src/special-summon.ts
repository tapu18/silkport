import { world, type Dimension, type Entity } from "@minecraft/server";
import { deserializeStorage, fallingStructureId, isSummonableCopy, paintingBlock, summonStructureId, type Position, type SavedItem, type SpecialSummon, type StackSpec } from "@je2be/core/host";
import { startCloud } from "./clouds.ts";
import { startItemAge } from "./dropped-item.ts";
import { spawnFrame } from "./frames.ts";
import { startFall } from "./falling-blocks.ts";
import { startFlight } from "./flight.ts";
import { applyTransform } from "./entity-nbt.ts";
import { applyStateFields } from "./entity-state.ts";
import { buildStack } from "./item-command.ts";
import { canFloat, setFloating } from "./lift.ts";
import { placePainting } from "./paintings.ts";
import { startPotion } from "./potions.ts";

const vector = ([x, y, z]: Position) => ({x, y, z});

const stackOf = (spec: StackSpec, itemIds: ReadonlyMap<string, string>) =>
  buildStack(spec, id => itemIds.get(id) ?? (() => { throw Error(`no unambiguous Bedrock item mapping for ${id}`); })());

function dropItem(dimension: Dimension, position: Position, spec: StackSpec, itemIds: ReadonlyMap<string, string>): Entity {
  const stack = stackOf(spec, itemIds);
  if (spec.amount > stack.maxAmount) throw Error(`count ${spec.amount} exceeds the Bedrock stack size of ${spec.id}`);
  stack.amount = spec.amount;
  return dimension.spawnItem(stack, vector(position));
}

/** Bedrock places a structure at whole blocks, so the entity moves to the exact point in the same tick. */
function placeStructure(dimension: Dimension, position: Position, type: string, structure = summonStructureId(type)): Entity {
  const block = vector(paintingBlock(position)), near = {type: `minecraft:${type}`, location: block, maxDistance: 3};
  const before = new Set(dimension.getEntities(near).map(entity => entity.id));
  world.structureManager.place(structure, dimension, block, {includeBlocks: false});
  const placed = dimension.getEntities(near).find(entity => !before.has(entity.id));
  if (!placed) throw Error(`Bedrock did not place ${type}`);
  return placed;
}

/** Create a type that Bedrock's `summon` refuses (#964), or nothing for an item without a stack. `type` is its Bedrock ID. */
export function spawnSpecial(dimension: Dimension, position: Position, type: string, special: SpecialSummon, tags: readonly string[], itemIds: ReadonlyMap<string, string>): Entity | undefined {
  if (special.kind === "item" && !special.stack) return;
  if (special.kind === "painting") {
    const {variant, facing} = special;
    const painting = placePainting(dimension, {variant, facing, block: paintingBlock(position)}, tags);
    if (!painting) throw Error(`Bedrock dropped the painting ${variant} at ${position.join(" ")}: it needs a wall and free space`);
    return painting;
  }
  if (special.kind === "frame") {
    const {frame} = special;
    return spawnFrame(dimension, position, type, frame, frame.shown && stackOf(frame.shown.stack, itemIds));
  }
  const entity = special.kind === "item" ? dropItem(dimension, position, special.stack!, itemIds)
    : isSummonableCopy(type) || type === "splash_potion" ? dimension.spawnEntity(`minecraft:${type}` as never, vector(position))
    : placeStructure(dimension, position, type, special.kind === "falling" ? fallingStructureId(special.fall.block) : undefined);
  try {
    if (special.kind === "cloud") startCloud(entity, special.cloud);
    if (special.kind === "item") {
      startItemAge(entity);
      applyStateFields(entity, special.fields);
    }
    // A pearl that nobody threw leaves no endermite in Java.
    if (type === "ender_pearl") entity.triggerEvent("je2be:summoned");
    if (special.kind === "potion") startPotion(entity, special.effects);
    if (special.kind === "projectile" || special.kind === "potion") startFlight(entity);
    if (canFloat(entity)) setFloating(entity, special.noGravity === true);
    // Also clears the random motion that Bedrock gives a dropped item.
    applyTransform(entity, {...(special.kind !== "item" && {position}), ...(special.kind !== "cloud" && {motion: special.motion ?? [0, 0, 0]})});
    if (special.kind === "falling") startFall(entity, special.fall);
    return entity;
  } catch (error) { entity.remove(); throw error; }
}

/** Place a dropped item of the Java world (#1201). Its stack already has the Bedrock ID. */
export function spawnSavedItem(dimension: Dimension, position: Position, {stack: {components, ...spec}, ...state}: SavedItem): Entity {
  const compared = components === undefined ? undefined : deserializeStorage(components);
  const stack = {...spec, ...(compared?.type === "compound" && {compared})};
  return spawnSpecial(dimension, position, "item", {kind: "item", stack, ...state}, [], new Map([[spec.id, spec.id]]))!;
}
