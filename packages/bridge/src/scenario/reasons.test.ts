import { existsSync } from "node:fs";
import { join } from "node:path";
import { reportCodes } from "@je2be/converter";
import { expect, it } from "vitest";
import { repoRoot } from "../paths.ts";
import { loadScenarios, validateScenario } from "./load.ts";
import { reasonCodes, reasonIssues, reasonTables, warningCodes } from "./reasons.ts";

const known = (reason: string) => () => validateScenario({ id: "s", description: "", setup: [], actions: [], observe: {}, knownDiffs: { "scores.t.#a": reason } });

it("requires an Issue number or a listed warning code in a knownDiffs reason (#2026)", () => {
  expect(known("BE に API がない")).toThrow("s: knownDiffs の scores.t.#a の理由には");
  expect(known("警告 CMD_NO_SUCH_CODE")).toThrow("警告コード");
  expect(known("恒久の差：docs/compatibility/commands.md")).toThrow("警告コード");
  expect(known("BE に API がない（#584）")).not.toThrow();
  expect(known("BE に API がない（警告 CMD_STAND_PITCH）")).not.toThrow();
});

it("reads the same warning codes as the converter reports", () => {
  expect([...warningCodes()].sort()).toEqual([...new Set(reportCodes().map(({ code }) => code))].sort());
});

it("reads each reference in a reason once", () => {
  const reason = "CMD_STAND_PITCH と CMD_STAND_PITCH、CMD_NO_SUCH_CODE、#12・#3・#12、docs/compatibility/entities.md の `Pos`";
  expect([reasonCodes(reason), reasonIssues(reason), reasonTables(reason)]).toEqual([["CMD_STAND_PITCH"], [12, 3], ["docs/compatibility/entities.md"]]);
});

it("points only at compatibility tables that exist", () => {
  for (const s of loadScenarios()) for (const reason of Object.values(s.knownDiffs ?? {})) {
    for (const table of reasonTables(reason)) expect(existsSync(join(repoRoot, table)), `${s.id}: ${table}`).toBe(true);
  }
});
