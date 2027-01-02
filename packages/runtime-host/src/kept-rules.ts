import { BEDROCK_BLOCK_LIMIT, BLOCK_LIMIT_RULE, COMMAND_LIMIT_RULE, defaultExecutionBudget, FORK_LIMIT_RULE, JAVA_COMMAND_LIMIT, NETHER_PORTAL_RULE, type ExecutionBudget } from "@je2be/core/host";
import type { Properties } from "./persistence.ts";

// Java game rules that Bedrock lacks and the runtime applies itself (#1016, #2063, #2238). The pack keeps their values.

const defaults: ReadonlyMap<string, number> = new Map([
  [BLOCK_LIMIT_RULE, BEDROCK_BLOCK_LIMIT], [NETHER_PORTAL_RULE, 1], [COMMAND_LIMIT_RULE, JAVA_COMMAND_LIMIT], [FORK_LIMIT_RULE, JAVA_COMMAND_LIMIT],
]);
const values = new Map(defaults);
let saved = new Map(defaults);

const property = (id: string): string => `je2be:${id}`;

/** The value of a rule by its Java ID, 1 or 0 for a boolean. Undefined for a rule that the runtime does not keep. */
export const keptRule = (id: string): number | undefined => values.get(id);
/** Kept in memory, because a command block cannot write a world property. `saveKeptRules` follows in the same tick. */
export function changeKeptRule(id: string, value: number): void { if (values.has(id)) values.set(id, value); }
/** `initial` has the values of the converted world. */
export function restoreKeptRules(properties: Properties, initial: Readonly<Record<string, number | undefined>> = {}): void {
  for (const [id, fallback] of defaults) {
    const stored = properties.get(property(id));
    values.set(id, typeof stored === "string" ? Number(stored) : initial[id] ?? fallback);
  }
  saved = new Map(values);
}
export function saveKeptRules(properties: Properties): void {
  for (const [id, value] of values) {
    if (saved.get(id) === value) continue;
    properties.set(property(id), String(value));
    saved.set(id, value);
  }
}

let budget: ExecutionBudget = defaultExecutionBudget;
/**
 * The limits of an execution that starts now (#2238). As in Java, a change inside one applies from the next. The same
 * object is returned until a rule changes.
 */
export function javaBudget(): ExecutionBudget {
  const commands = Math.max(1, values.get(COMMAND_LIMIT_RULE)!), forks = Math.max(0, values.get(FORK_LIMIT_RULE)!);
  if (budget.commands === commands && budget.forks === forks) return budget;
  const {instructions, branches} = defaultExecutionBudget;
  return budget = {
    ...defaultExecutionBudget, commands, forks,
    // The safety limits must not stop what Java runs to the end. Of two instructions Java counts at least one: it does not
    // count `return`, which runs once for each call of a function.
    instructions: Math.max(instructions, 2 * commands),
    // A map that asks for more branches than usual gets them. Otherwise the limit for safety stays (#1364).
    branches: forks > JAVA_COMMAND_LIMIT ? Math.max(branches, forks) : branches,
  };
}
