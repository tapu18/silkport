import { isDisplayType } from "@je2be/core/host";
import type { Entity, Player, Vector3 } from "@minecraft/server";
import { interactionEyeHeight } from "./interaction.ts";

// What a player looks at, for the looking_at condition of predicates (#914).

const REACH = 100;
/** Their Java entities have no size, so a view line never hits them. */
const sizeless = (type: string) => type === "je2be:marker" || isDisplayType(type);
const eyes = (entity: Entity): Vector3 => {
  const {x, y, z} = entity.location;
  if (entity.typeId === "je2be:interaction") return {x, y: y + interactionEyeHeight(entity), z};
  if (entity.getComponent("minecraft:health") && !entity.typeId.startsWith("je2be:")) return entity.getHeadLocation();
  // Java puts the eyes of other entities at 85% of their height.
  const {center, extent} = entity.getAABB();
  return {x, y: center.y - extent.y + extent.y * 2 * 0.85, z};
};

/** The axis of each block face, and the side of it that lies outside the block. */
const FACES: Record<string, readonly ["x" | "y" | "z", 1 | -1]> = {Up: ["y", 1], Down: ["y", -1], South: ["z", 1], North: ["z", -1], East: ["x", 1], West: ["x", -1]};
/** Eyes no deeper than this behind a face only touch it. BE computes where a ray hits in single precision (#1824). */
const TOUCH = 1e-4;

/** Whether a block that stops movement lies between two points. A block that `to` only touches does not. */
function blocked({dimension}: Player, from: Vector3, to: Vector3): boolean {
  const direction = {x: to.x - from.x, y: to.y - from.y, z: to.z - from.z};
  const distance = Math.hypot(direction.x, direction.y, direction.z);
  if (!distance) return false;
  // `maxDistance` of BE limits how many block borders the ray crosses, not its length (#1738). So let it cross all of them, and check the hit.
  const borders = (["x", "y", "z"] as const).reduce((sum, axis) => sum + Math.abs(Math.floor(to[axis]) - Math.floor(from[axis])), 0);
  const hit = dimension.getBlockFromRay(from, direction, {maxDistance: borders + 1, includeLiquidBlocks: false, includePassableBlocks: false});
  if (!hit) return false;
  // Compare along the axis of the face alone: `faceLocation` is off by the rounding of the ray on the other two, and can even belong to the next block there.
  const [axis, outward] = FACES[hit.face]!;
  // BE wraps 1 to 0, so a face on the far border of its block reads as 0.
  const offset = hit.faceLocation[axis], face = hit.block[axis] + (outward > 0 && offset < TOUCH ? 1 : offset);
  return (face - to[axis]) * outward > TOUCH;
}

/** Java takes the nearest entity on the view line, whatever it is, and then tests whether a block hides that entity's eyes. */
export function lookedAtEntity(player: Player): Entity | undefined {
  const from = player.getHeadLocation();
  const [hit] = player.dimension.getEntitiesFromRay(from, player.getViewDirection(), {maxDistance: REACH, ignoreBlockCollision: true})
    .filter(({entity}) => entity.id !== player.id && !sizeless(entity.typeId)
      && !(entity.typeId === "minecraft:player" && (entity as Player).getGameMode() === "Spectator"))
    .sort((a, b) => a.distance - b.distance);
  return hit && !blocked(player, from, eyes(hit.entity)) ? hit.entity : undefined;
}
