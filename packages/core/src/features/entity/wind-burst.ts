import type { Position } from "../../runtime/context.ts";

// How the burst of a wind charge moves dropped items (#1747) and mobs (#1968). Bedrock pushes them by numbers of its own.
// Measured in docs/findings/04-Script-API/1747-wind-burst-items.md and 1968-wind-burst-mobs.md.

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
}

/** Since 1.21.2, whose bursts leave dropped items and armor stands where they are. */
export const newestWindBurstRules: WindBurstRules = {origin: "hit", power: [1.2, 1.2], scale: 1.22, breeze: [3, 3]};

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
