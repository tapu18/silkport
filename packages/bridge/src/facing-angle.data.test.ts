import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { facingRotation } from "@je2be/core/host";

const {angles} = JSON.parse(readFileSync(new URL("../../../poc/eye-height/java-26.3.json", import.meta.url), "utf8")) as {angles: number[][]};

it("faces a point with the angles that Java recorded, to the last bit (#801)", () => {
  expect(angles).toHaveLength(400);
  for (const [x, y, z, toX, toY, toZ, yaw, pitch] of angles as [number, number, number, number, number, number, number, number][]) {
    expect(facingRotation([x, y, z], [toX, toY, toZ]), `${[x, y, z]} to ${[toX, toY, toZ]}`).toEqual([Math.fround(yaw), Math.fround(pitch) + 0]);
  }
});
