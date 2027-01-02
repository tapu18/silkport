import { expect, it } from "vitest";
import { recordJobs, versionJobs } from "./record-goldens.ts";

it("puts every scenario and file in exactly one job (#994)", () => {
  const ids = Array.from({ length: 65 }, (_, i) => `s${i}`), files = ["a", "b", "c"];
  const jobs = recordJobs("suite", ids, files, { scenarios: 30, files: 2 });
  expect(jobs.map(({ name }) => name)).toEqual(["scenarios-1", "scenarios-2", "scenarios-3", "files-1", "files-2"]);
  expect(jobs.flatMap(({ scenarios }) => scenarios).sort()).toEqual([...ids].sort());
  expect(jobs.filter(({ scenarios }) => scenarios.length).every(({ files }) => files.join() === "suite")).toBe(true);
  expect(jobs.slice(3).flatMap(({ files }) => files).sort()).toEqual(files);
});

it("has no job when nothing is left to record", () => {
  expect(recordJobs("suite", [], [])).toEqual([]);
});

it("runs only the scenarios without their own version on an older Java (#2237)", () => {
  const jobs = versionJobs("suite", [{ id: "a" }, { id: "b", java: { version: "1.20.5" } }, { id: "c" }]);
  expect(jobs).toEqual([{ name: "scenarios-1", files: ["suite"], scenarios: ["a", "c"] }]);
});
