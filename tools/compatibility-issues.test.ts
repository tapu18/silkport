import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { Row } from "./compatibility-inventory.ts";
import { closedIssues, commandIssue, familyIssues, untrackedRows } from "./compatibility-issues.ts";

it("leaves no uninvestigated ledger row without an open issue (#717)", () => {
  const rows = readFileSync(new URL("../docs/compatibility.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as Row);
  expect(rows.some(row => row.method === "uninvestigated")).toBe(true);
  expect(untrackedRows(rows)).toEqual([]);
});

it("reports uninvestigated rows without an issue or with a closed one, and no others", () => {
  const row = (id: string, issue: number | null, method: Row["method"] = "uninvestigated") => ({ family: "command" as const, id, method, issue });
  expect(untrackedRows([row("a", null), row("b", 112), row("c", 179), row("d", null, "runtime"), row("e", 112, "native")]))
    .toEqual(["command:a (no issue)", "command:b (#112)"]);
});

it("assigns command shapes to the open issue of the family", () => {
  expect(commandIssue("team modify team<minecraft:team> color reset")).toBe(familyIssues.command);
  expect(commandIssue("random reset *")).toBe(familyIssues.command);
  for (const issue of Object.values(familyIssues)) expect(closedIssues.has(issue)).toBe(false);
});
