import { expect, it } from "vitest";
import { spreadPoints, SPREAD_LIMITS, type SpreadRequest } from "./spread-players.ts";

/** A fixed sequence, so that a failure repeats. */
const seeded = (seed = 1) => () => (seed = seed * 48271 % 2147483647) / 2147483647;
const request = (given: Partial<SpreadRequest>): SpreadRequest => ({center: [24.5, 24.5], distance: 0, range: 10, count: 3, random: seeded(), surface: () => -60, ...given});

it("places every entity in the middle of a block within the range, and apart", () => {
  const points = spreadPoints(request({distance: 5, range: 5}))!;
  expect(points).toHaveLength(3);
  for (const [i, [x, y, z]] of points.entries()) {
    expect([Math.abs(x % 1), y, Math.abs(z % 1)]).toEqual([0.5, -60, 0.5]);
    expect(Math.max(Math.abs(x - 24.5), Math.abs(z - 24.5))).toBeLessThanOrEqual(5.5);
    // Each moved by up to half a block on each axis after they were apart.
    for (const other of points.slice(i + 1)) expect(Math.hypot(x - other[0], z - other[2])).toBeGreaterThan(5 - Math.SQRT2);
  }
});

it("finds the only column with a floor, and fails without one", () => {
  const only = (x: number, z: number) => x === 20 && z === 30 ? 7 : undefined;
  expect(spreadPoints(request({surface: only}))).toEqual(Array(3).fill([20.5, 7, 30.5]));
  expect(spreadPoints(request({surface: () => undefined}))).toBeUndefined();
});

it("gives up on a place that is too small before it compares anything, and bounds what it reads", () => {
  let reads = 0;
  const surface = () => { reads++; return undefined; };
  expect(spreadPoints(request({distance: 5, range: 5, count: 50, surface}))).toBeUndefined();
  expect(reads).toBe(0);
  expect(spreadPoints(request({range: 1000, surface}))).toBeUndefined();
  expect(reads).toBeLessThanOrEqual(SPREAD_LIMITS.columns + 3);
});
