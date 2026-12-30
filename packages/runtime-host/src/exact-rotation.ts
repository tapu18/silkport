import type { Dimension, Entity, Vector2 } from "@minecraft/server";
import { attempt } from "./host-result.ts";

// Bedrock wraps every angle that it is given, and loses the last bits of many on the way: 33.3 becomes 33.300003 (#803,
// poc/entity-rotation). Java keeps them, so an angle that lost some is held beside the entity.

const property = "je2be:rotation";
const f = Math.fround;

/** Bedrock's yaw or pitch after it was given one: 32-bit arithmetic that wraps to -180…180. */
export function wrapped(angle: number): number {
  const turned = f(f(angle) + 180) % 360;
  return f((turned < 0 ? f(turned + 360) : turned) - 180);
}
export const wrappedRotation = ({x, y}: Vector2): Vector2 => ({x: wrapped(x), y: wrapped(y)});

/** Java's float for the angle, within the half turn that Bedrock keeps too. */
function javaAngle(angle: number): number {
  const turned = f(angle) % 360;
  return turned >= 180 ? turned - 360 : turned < -180 ? turned + 360 : turned;
}
/** Of a rotation that Bedrock changes, what Java stores. Undefined for one that both keep alike. */
export function exactRotation({x, y}: Vector2): Vector2 | undefined {
  const exact = {x: javaAngle(x), y: javaAngle(y)};
  // Half a turn is -180 for Bedrock and either sign for Java.
  const lost = (angle: number) => Math.abs(angle) !== 180 && wrapped(angle) !== angle;
  return lost(exact.x) || lost(exact.y) ? exact : undefined;
}

/** Hold the rotation that the entity was just given. */
export function holdRotation(entity: Entity, rotation: Vector2): void {
  const exact = exactRotation(rotation);
  entity.setDynamicProperty(property, exact && {...exact, z: 0});
}

/** Give the entity a rotation, and hold it. */
export function turn(entity: Entity, rotation: Vector2): void {
  entity.setRotation(rotation);
  holdRotation(entity, rotation);
}

/** The rotation without Bedrock's loss. An angle that something else has changed since stays as it is. */
export function heldRotation(entity: Entity, {x, y}: Vector2 = entity.getRotation()): Vector2 {
  const held = entity.getDynamicProperty(property);
  if (typeof held !== "object") return {x, y};
  return {x: wrapped(held.x) === x ? held.x : x, y: wrapped(held.y) === y ? held.y : y};
}

/** The angles that a `tp` gives, and where. Undefined for one without angles, and for one in an `execute` of its own. */
export function teleportAngles(command: string, [yaw, pitch]: readonly [number, number]): {self: boolean; place: string; rotation: Vector2} | undefined {
  const [, target, place, ...angles] = /^(?:tp|teleport) (?:(.*) )??((?:[~^\-.\d]\S* ){3})(~?)(-?[\d.]*) (~?)(-?[\d.]*)(?: (?:true|false))?$/s.exec(command) ?? [];
  if (place === undefined) return;
  const angle = (relative: string, digits: string, from: number) => relative ? from + Number(digits) : digits ? Number(digits) : NaN;
  const rotation = {y: angle(angles[0]!, angles[1]!, yaw), x: angle(angles[2]!, angles[3]!, pitch)};
  if (!Number.isFinite(rotation.x) || !Number.isFinite(rotation.y)) return;
  return {self: target === undefined || target === "@s", place: place.trim(), rotation};
}

/** Undefined for `^` coordinates. */
function destination(place: string, origin: readonly [number, number, number]): [number, number, number] | undefined {
  const at = place.split(" ").map((token, axis) => token.startsWith("~") ? origin[axis]! + Number(token.slice(1)) : Number(token));
  return at.every(Number.isFinite) ? at as [number, number, number] : undefined;
}

/**
 * After a `tp` that Bedrock ran: hold its angles for those that it turned. It does not tell which these are, but it moves
 * them all to one place.
 */
export function holdTeleported(dimension: Dimension, command: string, context: {position: readonly [number, number, number]; rotation: readonly [number, number]}, executor: () => Entity | undefined): void {
  const given = teleportAngles(command, context.rotation), exact = given && exactRotation(given.rotation);
  if (!exact) return;
  const result = attempt(() => {
    const at = given.self ? undefined : destination(given.place, context.position);
    const self = given.self ? executor() : undefined, moved = self ? [self] : at ? dimension.getEntities({location: {x: at[0], y: at[1], z: at[2]}, maxDistance: 0.1}) : [];
    const {x, y} = wrappedRotation(exact);
    for (const entity of moved) {
      if (!entity.isValid) continue;
      const read = entity.getRotation();
      // Bedrock limits a steep pitch here.
      if (read.y === y && (read.x === x || Math.abs(x) > 89)) holdRotation(entity, exact);
    }
  });
  if (!result.ok) console.warn(`[je2be] rotation after tp: ${result.error.message}`);
}
