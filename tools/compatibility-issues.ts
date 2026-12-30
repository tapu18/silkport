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

/** Server administration and development commands, as listed in #389. */
const administration = new Set([
  "ban", "ban-ip", "banlist", "pardon", "pardon-ip", "op", "deop", "whitelist", "kick", "list", "save-all", "save-on", "save-off", "stop",
  "seed", "help", "publish", "unpublish", "setidletimeout", "transfer", "version", "fetchprofile", "jfr", "perf", "debug", "test", "reload", "datapack",
]);
/** Team membership, as listed in #1976. `team modify` and `team list` are outside it. */
const teamMembership = new Set(["add", "remove", "empty", "join", "leave"]);

/** The open issue that takes on an uninvestigated command shape: a narrower one when it names the command, or the family's. */
export function commandIssue(shape: string): number {
  const [name = "", action = ""] = shape.split(" ");
  if (administration.has(name)) return 389;
  if (name === "team" && teamMembership.has(action)) return 1976;
  return familyIssues.command;
}

/**
 * Closed issues that uninvestigated rows used to point at (#717). Add an issue here when it closes and leaves
 * uninvestigated rows behind: the ledger then fails until the rows name an open one.
 */
export const closedIssues: ReadonlySet<number> = new Set([72, 90, 112, 462, 684]);

/** Uninvestigated rows without an issue, or with one known to be closed. */
export function untrackedRows(rows: Iterable<Pick<Row, "family" | "id" | "method" | "issue">>): string[] {
  return [...rows].filter(row => row.method === "uninvestigated" && (row.issue === null || closedIssues.has(row.issue)))
    .map(row => `${row.family}:${row.id} (${row.issue === null ? "no issue" : `#${row.issue}`})`);
}
