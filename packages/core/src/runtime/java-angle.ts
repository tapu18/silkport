import type { Position, Rotation } from "./execution-host.ts";

/**
 * Java's facing angles, to the last bit (#801). Java approximates atan2 with a table of 257 arc sines and one step of the fast
 * inverse square root, and keeps the angles as floats. Compared with 400 angles in each of 8 versions from 1.20.4 to 26.3
 * (poc/eye-height).
 */
const steps = 256;
const arcSines = Float64Array.from({length: steps + 1}, (_, i) => Math.asin(i / steps));
const cosines = arcSines.map(Math.cos);
/** Adding this to a number below 2 rounds it to a multiple of 1/256, half to even. */
const bias = 2 ** 44;
/** Java multiplies by a float constant here. */
const degrees = Math.fround(180 / Math.fround(Math.PI));

const view = new DataView(new ArrayBuffer(8));
function inverseSquareRoot(value: number): number {
  view.setFloat64(0, value);
  const high = view.getUint32(0), low = view.getUint32(4);
  // 0x5FE6EB50C7B537AA minus half of the bits, as a 64-bit integer.
  const halfLow = (high << 31 | low >>> 1) >>> 0, borrow = 0xC7B537AA < halfLow ? 1 : 0;
  view.setUint32(0, 0x5FE6EB50 - (high >>> 1) - borrow);
  view.setUint32(4, 0xC7B537AA - halfLow);
  const guess = view.getFloat64(0);
  return guess * (1.5 - 0.5 * value * guess * guess);
}

function atan2(y: number, x: number): number {
  const steep = Math.abs(y) > Math.abs(x), scale = inverseSquareRoot(x * x + y * y);
  const cosine = (steep ? Math.abs(y) : Math.abs(x)) * scale, sine = (steep ? Math.abs(x) : Math.abs(y)) * scale;
  const near = bias + sine - bias, index = near * steps;
  const rest = sine * cosines[index]! - cosine * near;
  let angle = arcSines[index]! + (6 + rest * rest) * rest * 0.16666666666666666;
  if (steep) angle = Math.PI / 2 - angle;
  if (x < 0) angle = Math.PI - angle;
  return y < 0 ? -angle : angle;
}

/** -180 up to, but not including, 180. Adding 0 turns -0 into 0. */
function wrapped(angle: number): number {
  const rest = Math.fround(angle) % 360;
  return (rest >= 180 ? rest - 360 : rest < -180 ? rest + 360 : rest) + 0;
}

export function facingRotation(from: Position, to: Position): Rotation {
  const x = to[0] - from[0], y = to[1] - from[1], z = to[2] - from[2];
  return [wrapped(Math.fround(atan2(z, x) * degrees) - 90), wrapped(-(atan2(y, Math.sqrt(x * x + z * z)) * degrees))];
}
