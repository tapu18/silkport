import type { Family, Row } from "./compatibility-inventory.ts";

/** The open issue that tracks each whole family. Rows nobody has investigated yet belong to it. */
export const familyIssues: Record<Family, number> = {
  advancement_trigger: 176,
  attribute: 177,
  click: 178,
  command: 179,
  component: 180,
  effect: 181,
  entity: 182,
  game_rule: 183,
  hover: 184,
  loot_condition: 185,
  loot_entry: 186,
  loot_function: 187,
  particle: 188,
  sound: 189,
};

/** The open issue that takes on an uninvestigated command shape. No narrower one is open now, so it is the family's. */
export function commandIssue(_shape: string): number {
  return familyIssues.command;
}

/**
 * Closed issues that uninvestigated rows used to point at (#717). Add an issue here when it closes and leaves
 * uninvestigated rows behind: the ledger then fails until the rows name an open one.
 */
export const closedIssues: ReadonlySet<number> = new Set([72, 90, 112, 360, 462, 684]);

/** Uninvestigated rows without an issue, or with one known to be closed. */
export function untrackedRows(rows: Iterable<Pick<Row, "family" | "id" | "method" | "issue">>): string[] {
  return [...rows].filter(row => row.method === "uninvestigated" && (row.issue === null || closedIssues.has(row.issue)))
    .map(row => `${row.family}:${row.id} (${row.issue === null ? "no issue" : `#${row.issue}`})`);
}
