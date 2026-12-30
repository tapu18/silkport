import type { Position } from "../../runtime/context.ts";

// How the burst of a wind charge moves dropped items (#1747). Bedrock always pushes them, by numbers of its own.
// Measured in docs/findings/04-Script-API/1747-wind-burst-items.md.

/** The push of the Java version of the world. The newest versions leave dropped items where they are. */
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

/** How far off the block a charge bursts by `origin: "hit"`. */
export const BURST_OFFSET = 0.25;

/** The box and the eyes of a dropped item. */
const HALF = 0.125, EYES = 0.2125;
/** Java looks at two places on each axis of a box this small, the horizontal ones off its middle. */
const LOW = 1 / 6, STEP = 1 / 6;

/** The places of an item's box that the burst has to see. The share it sees weakens the push. */
export function burstSamples([x, y, z]: Position): Position[] {
  return [0, 1].flatMap(i => [0, 1].flatMap(j => [0, 1].map((k): Position => [x - HALF + LOW + i * STEP, y + j * STEP, z - HALF + LOW + k * STEP])));
}

/** The velocity that a burst of this power at `from` adds to an item at `at`, of whose samples it sees the share `seen`. */
export function burstPush(from: Position, at: Position, power: number, scale: number, seen: number): Position {
  const near = 1 - Math.hypot(...at.map((value, axis) => value - from[axis]!)) / (2 * power);
  const away: Position = [at[0] - from[0], at[1] + EYES - from[1], at[2] - from[2]], length = Math.hypot(...away);
  if (near <= 0 || length === 0) return [0, 0, 0];
  const by = near * scale * seen / length;
  return [away[0] * by, away[1] * by, away[2] * by];
}
