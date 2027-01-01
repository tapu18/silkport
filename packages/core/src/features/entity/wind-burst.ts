import type { Position } from "../../runtime/context.ts";

// How the burst of a wind charge moves dropped items (#1747) and mobs (#1968), and the mob that the charge hit (#2116). Bedrock
// pushes them by numbers of its own. Measured in docs/findings/04-Script-API/: 1747-wind-burst-items.md, 1968-wind-burst-mobs.md
// and 2116-wind-charge-hits.md.

/** The push of the Java version of the world. */
export interface WindBurstRules {
  /** Where a charge that hit a block bursts: at its place before the last tick of its flight, or just off the block. */
  origin: "start" | "hit";
  /** The burst reaches twice its power, which Java picks between these two each time. */
  power: [least: number, most: number];
  /** What the push of a charge that a player or a command shoots is multiplied by. That of a breeze is not. */
  scale: number;
  /** The power of the charge of a breeze. */
  breeze: [least: number, most: number];
  /** Where a charge that hit an entity bursts: at its place before the last tick of its flight, or on the box of the entity, grown by 0.3 or by up to as much with the age of the charge. */
  struck: "start" | "wide" | "aging";
  /** The hit itself throws the entity away from who shot the charge, and only if somebody did. Otherwise it throws along the flight. */
  fromShooter?: true;
  /** Bursts leave dropped items and armor stands where they are. */
  spares?: true;
}

/** Since 1.21.6. */
export const newestWindBurstRules: WindBurstRules = {origin: "hit", power: [1.2, 1.2], scale: 1.22, breeze: [3, 3], struck: "aging", spares: true};

/** How far off the block a charge bursts by `origin: "hit"`. */
export const BURST_OFFSET = 0.25;

/** What a burst sees of an entity: its box, and how far its eyes are above its feet. */
export interface BurstTarget { min: Position; max: Position; eyes: number }

const ITEM = 0.125;
/** Java's box and eyes of a dropped item at this place. */
export const itemTarget = ([x, y, z]: Position): BurstTarget => ({min: [x - ITEM, y, z - ITEM], max: [x + ITEM, y + 2 * ITEM, z + ITEM], eyes: 0.2125});

/** The places of a box that the burst has to see. The share it sees weakens the push. Java leaves the vertical ones uncentered. */
export function burstSamples({min, max}: Pick<BurstTarget, "min" | "max">): Position[] {
  const [xs, ys, zs] = min.map((low, axis) => {
    const size = max[axis]! - low, step = 1 / (2 * size + 1), count = Math.floor(1 / step), offset = axis === 1 ? 0 : (1 - count * step) / 2;
    return Array.from({length: count + 1}, (_, i) => low + size * i * step + offset);
  }) as [number[], number[], number[]];
  return xs.flatMap(x => ys.flatMap(y => zs.map((z): Position => [x, y, z])));
}

/** The velocity that a burst of this power at `from` adds to an entity at `at`, of whose samples it sees the share `seen`. */
export function burstPush(from: Position, at: Position, eyes: number, power: number, scale: number, seen: number): Position {
  const near = 1 - Math.hypot(...at.map((value, axis) => value - from[axis]!)) / (2 * power);
  const away: Position = [at[0] - from[0], at[1] + eyes - from[1], at[2] - from[2]], length = Math.hypot(...away);
  if (near <= 0 || length === 0) return [0, 0, 0];
  const by = near * scale * seen / length;
  return [away[0] * by, away[1] * by, away[2] * by];
}

const WIDE = 0.3, ACCELERATION = 0.1;
/**
 * Where a charge launched at `launch` with the velocity `way` bursts on the entity it hit. This follows Java's flight, as
 * Bedrock's charge does not speed up, and can stay at the box for some ticks before it hits.
 */
export function struckPoint({struck}: WindBurstRules, launch: Position, way: Position, {min, max}: Pick<BurstTarget, "min" | "max">): Position {
  const speed = Math.hypot(...way), at = (ticks: number): Position => [launch[0] + way[0] * ticks, launch[1] + way[1] * ticks, launch[2] + way[2] * ticks];
  if (speed === 0) return launch;
  /** When the charge reaches the box grown by this much, at the speed of its launch. */
  const entry = (grown: number) => Math.max(0, ...way.flatMap((step, axis) => step === 0 ? [] : [((step > 0 ? min[axis]! - grown : max[axis]! + grown) - launch[axis]!) / step]));
  if (struck === "start") return at(Math.max(0, Math.ceil(entry(WIDE)) - 1));
  if (struck === "wide") return at(entry(WIDE));
  // From the 8th tick on the box does not grow any more.
  for (let age = 1; age < 8; age++) {
    const reached = entry(Math.max(0, (age - 2) / 20));
    if (age * speed + ACCELERATION * age * (age + 1) / 2 >= reached * speed) return at(reached);
  }
  return at(entry(WIDE));
}

const KNOCKBACK = 0.4;
/** The velocity after a hit that throws an entity towards `away`. Java takes any direction where that has no horizontal part. */
export function knockedBack(velocity: Position, away: readonly [x: number, z: number], resistance: number, onGround: boolean): Position {
  const strength = KNOCKBACK * (1 - resistance);
  if (strength <= 0) return velocity;
  let [x, z] = away;
  while (x * x + z * z < 1e-5) [x, z] = [(Math.random() - Math.random()) * 0.01, (Math.random() - Math.random()) * 0.01];
  const by = strength / Math.hypot(x, z);
  return [velocity[0] / 2 + x * by, onGround ? Math.min(0.4, velocity[1] / 2 + strength) : velocity[1], velocity[2] / 2 + z * by];
}
