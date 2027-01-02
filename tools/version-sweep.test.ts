import { expect, it } from "vitest";
import { differences, failures } from "./version-sweep.ts";

it("finds the deepest places that differ (#2237)", () => {
  expect(differences({ a: { x: 1, y: [1, 2] } }, { a: { x: 1, y: [1, 3] }, b: 0 })).toEqual([
    { path: "a.y.1", version: 2, fixed: 3 }, { path: "b", version: undefined, fixed: 0 },
  ]);
  expect(differences({ a: [1] }, { a: [1] })).toEqual([]);
});

it("reads the error of each failed scenario from the log", () => {
  const log = ` FAIL  a.test.ts > scenario datapack/a > java matches the golden data
Error: java: x: Unknown
second line
 ❯ javaAction run-java.ts:75:37

 FAIL  a.test.ts > scenario convert/b > java matches the golden data
Error: other
 ❯ runJava run-java.ts:1:1
`;
  expect([...failures(log)]).toEqual([["datapack/a", "Error: java: x: Unknown\nsecond line"], ["convert/b", "Error: other"]]);
});
