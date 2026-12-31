export const heightmaps = ["world_surface", "motion_blocking", "motion_blocking_no_leaves", "ocean_floor"] as const;
type Measured = { id: string; properties: Record<string, string>; bits: number };

/** The heightmaps that count a block, e.g. `world_surface+motion_blocking`. */
const label = (bits: number): string => bits & 16 ? heightmaps.filter((_, bit) => bits & 1 << bit).join("+") || "none" : "not placed";

/** Blocks by the heightmaps that count them. A block whose states differ is listed as `id[key=value,…]` with the properties that decide. */
export function summarize(states: readonly Measured[]): Record<string, string[]> {
  const groups: Record<string, Set<string>> = {}, byId = new Map<string, Measured[]>();
  for (const state of states) byId.set(state.id, [...byId.get(state.id) ?? [], state]);
  for (const [id, all] of byId) {
    const keys = Object.keys(all[0]!.properties), name = (state: Measured, used: string[]) => used.length ? `${id}[${used.map(key => `${key}=${state.properties[key]}`).join(",")}]` : id;
    // Drop every property that decides nothing.
    let used = keys;
    for (const key of keys) {
      const rest = used.filter(other => other !== key), seen = new Map<string, number>();
      if (all.every(state => { const at = name(state, rest), known = seen.get(at); seen.set(at, state.bits); return known === undefined || known === state.bits; })) used = rest;
    }
    for (const state of all) (groups[label(state.bits)] ??= new Set()).add(name(state, used));
  }
  return Object.fromEntries(Object.entries(groups).sort().map(([key, found]) => [key, [...found].sort()]));
}
