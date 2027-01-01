import { BEDROCK_BLOCK_LIMIT, BLOCK_LIMIT_RULE, NETHER_PORTAL_RULE } from "@je2be/core/host";
import type { Properties } from "./persistence.ts";

// Java game rules that Bedrock lacks and the runtime applies itself (#1016, #2063). The pack keeps their values.

const defaults: ReadonlyMap<string, number> = new Map([[BLOCK_LIMIT_RULE, BEDROCK_BLOCK_LIMIT], [NETHER_PORTAL_RULE, 1]]);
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
