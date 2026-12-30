import { expect, it } from "vitest";
import { burstPush, burstSamples } from "./wind-burst.ts";

// The numbers are those of Java 1.20.4 to 1.21.1 (packages/runtime-host/src/wind-bursts.servers.test.ts).
it("pushes an item away from a burst, less with the distance", () => {
  const speed = (x: number, power: number, scale: number, seen = 1) => { const [vx, , vz] = burstPush([0, 0.25, 0], [x, 0, 0], power, scale, seen); return Math.hypot(vx, vz); };
  expect(speed(1, 1.2, 1.22)).toBeCloseTo(0.696, 3);
  expect(speed(2, 1.2, 1.22)).toBeCloseTo(0.195, 3);
  expect(speed(1, 1.2, 1.22, 0.25)).toBeCloseTo(0.174, 3);
  expect(speed(2.5, 1.2, 1.22)).toBe(0);
  expect(burstPush([1, 0.2125, 1], [1, 0, 1], 3, 1, 1)).toEqual([0, 0, 0]);
});

it("looks at eight places of an item", () => {
  const samples = burstSamples([0, 0, 0]);
  expect(samples).toHaveLength(8);
  for (const [axis, [low, high]] of [[0.0417, 0.2083], [0, 0.1667], [0.0417, 0.2083]].entries()) {
    expect(Math.min(...samples.map(at => at[axis]!))).toBeCloseTo(low!, 3);
    expect(Math.max(...samples.map(at => at[axis]!))).toBeCloseTo(high!, 3);
  }
});
