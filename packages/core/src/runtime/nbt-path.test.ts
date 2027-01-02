import { expect, it } from "vitest";
import { parseSnbt } from "../command/snbt.ts";
import { readNbtPath } from "../command/arguments.ts";
import { StringReader } from "../command/reader.ts";
import { getNbtPath } from "./nbt-path.ts";

it("resolves negative indices and compound filters in list order", () => {
  const root = parseSnbt('{list:[{id:1,v:10},{id:2,v:20},{id:1,v:30}]}');
  const path = (s: string) => readNbtPath(new StringReader(s));
  expect(getNbtPath(root, path('list[{id:1}].v'))).toEqual([parseSnbt('10'), parseSnbt('30')]);
  expect(getNbtPath(root, path('list[-1].v'))).toEqual([parseSnbt('30')]);
  expect(getNbtPath(root, path('list[9]'))).toEqual([]);
});

// Recorded on Java in scenarios/datapack/nbt-path-dots.json (#1659)
it("reads a trailing dot as nothing and rejects a filter after a dot", () => {
  const read = (s: string) => readNbtPath(new StringReader(s));
  for (const path of ["out", "out.a", "out{a:7}", "{a:7}", "list[0]", "list[]"]) expect(read(`${path}.`)).toEqual(read(path));
  const scaled = new StringReader("out. 2");
  expect(readNbtPath(scaled)).toEqual(read("out"));
  expect(scaled.cursor).toBe(4);
  for (const path of ["out.{a:7}", "out.{a:7}.a", "list[0].{b:1}", "out..", "out..a", "."]) expect(() => read(path)).toThrow();
});
