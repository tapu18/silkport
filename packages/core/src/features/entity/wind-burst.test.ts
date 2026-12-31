import { expect, it } from "vitest";
import { burstPush, burstSamples, itemTarget } from "./wind-burst.ts";

// The numbers are those of Java 1.20.4 to 1.21.1 (packages/runtime-host/src/wind-bursts.servers.test.ts).
it("pushes an item away from a burst, less with the distance", () => {
  const speed = (x: number, power: number, scale: number, seen = 1) => { const [vx, , vz] = burstPush([0, 0.25, 0], [x, 0, 0], 0.2125, power, scale, seen); return Math.hypot(vx, vz); };
  expect(speed(1, 1.2, 1.22)).toBeCloseTo(0.696, 3);
  expect(speed(2, 1.2, 1.22)).toBeCloseTo(0.195, 3);
  expect(speed(1, 1.2, 1.22, 0.25)).toBeCloseTo(0.174, 3);
  expect(speed(2.5, 1.2, 1.22)).toBe(0);
  expect(burstPush([1, 0.2125, 1], [1, 0, 1], 0.2125, 3, 1, 1)).toEqual([0, 0, 0]);
});

it("looks at eight places of an item", () => {
  const samples = burstSamples(itemTarget([0, 0, 0]));
  expect(samples).toHaveLength(8);
  for (const [axis, [low, high]] of [[0.0417, 0.2083], [0, 0.1667], [0.0417, 0.2083]].entries()) {
    expect(Math.min(...samples.map(at => at[axis]!))).toBeCloseTo(low!, 3);
    expect(Math.max(...samples.map(at => at[axis]!))).toBeCloseTo(high!, 3);
  }
});

// Recorded from Java 1.21.1 and 26.3 (packages/runtime-host/src/wind-burst-mobs.servers.test.ts).
it("pushes a mob by the height of its eyes", () => {
  const [pig] = burstPush([0, 0.25, 0], [2, 0, 0], 0.765, 1.2, 1.22, 1), [zombie] = burstPush([0, 0.25, 0], [2, 0, 0], 1.74, 1.2, 1.22, 1);
  expect(pig).toBeCloseTo(0.1892, 3);
  expect(zombie).toBeCloseTo(0.1569, 3);
});

it("looks at more places of a larger box", () => {
  const samples = burstSamples({min: [-0.3, 0, -0.3], max: [0.3, 1.95, 0.3]});
  expect(samples).toHaveLength(3 * 5 * 3);
  expect(Math.min(...samples.map(([x]) => x))).toBeCloseTo(-0.2545, 3);
  expect(Math.max(...samples.map(([, y]) => y))).toBeCloseTo(1.5918, 3);
});
