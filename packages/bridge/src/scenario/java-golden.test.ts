import { beforeEach, expect, it, vi } from "vitest";
import type { Scenario } from "./types.ts";

const { writeGolden } = vi.hoisted(() => ({ writeGolden: vi.fn() }));
vi.mock("./run-java.ts", () => ({ runJava: async () => ({ state: {}, log: [] }) }));
vi.mock("./java-version.ts", () => ({ scenarioJavaVersion: async () => undefined }));
vi.mock("./load.ts", () => ({ readGolden: () => undefined, writeGolden }));
const { checkJavaGolden } = await import("./java-golden.ts");

const scenario = { id: "test/missing", description: "", setup: [], actions: [], observe: {} } as Scenario;

beforeEach(() => writeGolden.mockClear());

it("writes a missing golden in the CI record job (#2237)", async () => {
  await checkJavaGolden(scenario, "1.20.4", { CI: "true", JE2BE_RECORD: "1" });
  expect(writeGolden).toHaveBeenCalledWith(scenario, { java: "1.20.4", state: {} }, undefined, "1.20.4");
});

it("rejects a missing golden in the other CI jobs", async () => {
  await expect(checkJavaGolden(scenario, undefined, { CI: "true" })).rejects.toThrow("正解データがない");
  await expect(checkJavaGolden(scenario, "1.20.4", { CI: "true" })).rejects.toThrow("正解データがない");
  expect(writeGolden).not.toHaveBeenCalled();
});
