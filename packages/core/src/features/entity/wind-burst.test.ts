import { expect, it } from "vitest";
import { windBurstRules } from "../../command/version.ts";
import { burstPush, burstSamples, itemTarget, knockedBack, newestWindBurstRules, struckPoint } from "./wind-burst.ts";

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

// Recorded from Java 1.20.5 to 26.3 (#2116, docs/findings/04-Script-API/2116-wind-charge-hits.md): a pig that stands on the floor.
it.each([
  [3837, -3, 0.9, 0.4958, 0.0517], [3837, -6, 0.9, 0.3741, 0], [3837, -9, 0.9, 0.6029, 0.1326],
  [3955, -3, 0.9, 0.9499, 0.5051], [3955, -6, 0.9, 0.8149, 0.4479], [3955, -6, 0.3, 1.0687, 0.5949],
  [4080, -3, 0.9, 1.1149, 0.6611], [4325, -9, 0.9, 1.1149, 0.6611],
  [4435, -1.5, 0.9, 1.1344, 0.8749], [4435, -3, 0.9, 1.1429, 0.8288], [5023, -6, 0.9, 1.1426, 0.7507], [5023, -9, 0.9, 1.1268, 0.6879], [5023, -3, 0.3, 1.1426, 0.7507], [5023, -6, 0.3, 1.1149, 0.6611],
])("throws the mob it hits in %i, from %f at %f a tick", (version, x, speed, along, up) => {
  const rules = windBurstRules(version) ?? newestWindBurstRules, hit = rules.fromShooter ? [0, -0.0784, 0] as const : knockedBack([0, -0.0784, 0], [speed, 0], 0, true);
  const push = burstPush(struckPoint(rules, [x, 0.45, 0], [speed, 0, 0], {min: [-0.45, 0, -0.45], max: [0.45, 0.9, 0.45]}), [0, 0, 0], 0.765, 1.2, rules.scale, 1);
  expect(hit[0] + push[0]).toBeCloseTo(along, 3);
  expect(Math.max(0, hit[1] + push[1])).toBeCloseTo(up, 3);
});

it("finds no place on the box for a charge that does not fly, or starts inside", () => {
  const box = {min: [-1, 0, -1], max: [1, 2, 1]} as const;
  expect(struckPoint(newestWindBurstRules, [5, 1, 0], [0, 0, 0], {min: [...box.min], max: [...box.max]})).toEqual([5, 1, 0]);
  expect(struckPoint(newestWindBurstRules, [0.5, 1, 0], [1, 0, 0], {min: [...box.min], max: [...box.max]})).toEqual([0.5, 1, 0]);
});

it("knocks back by the resistance, and lifts only from the ground", () => {
  expect(knockedBack([0.2, -0.1, 0], [3, 4], 0.5, false)).toEqual([0.1 + 0.12, -0.1, 0.16].map(n => expect.closeTo(n, 9)));
  expect(knockedBack([0, 1, 0], [1, 0], 0, true)[1]).toBe(0.4);
  expect(knockedBack([0.2, 0.3, 0], [1, 0], 1, true)).toEqual([0.2, 0.3, 0]);
  const [x, , z] = knockedBack([0, 0, 0], [0, 0], 0, false);
  expect(Math.hypot(x, z)).toBeCloseTo(0.4, 9);
});
