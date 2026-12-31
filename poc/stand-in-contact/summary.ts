import { kinds, mobs, playerPhases, rows, sculkPhases, starts, type Run, type Seen } from "./layout.ts";

/** What happened, by row and kind. */
export type Summary = Record<string, Record<string, string>>;
const names = Object.keys(kinds);

function entity(tag: string, seen: Seen | null, usual: number | undefined): string {
  if (!seen) return "gone";
  const by = Math.hypot(...seen.at.map((n, i) => n - starts[tag]![i]!));
  // A frame is in the middle of its block, wherever it was summoned in it.
  const moved = by > (tag.endsWith("item_frame") && !tag.includes("_other.") ? 0.7 : 0.25);
  return [seen.dimension ?? (seen.riding ? "riding" : moved ? seen.moving ? "keeps moving" : "moved" : "stays"),
    seen.burning && "burning", seen.health !== undefined && usual !== undefined && seen.health < usual && "hurt"].filter(Boolean).join(", ");
}

export function summarize(run: Run): Summary {
  const out: Summary = {};
  const usual = (kind: string) => run.entities[`idle.${kind}`]?.health;
  for (const row of [...Object.keys(rows), ...playerPhases]) for (const part of [row, `${row}_other`]) {
    const found = names.filter(kind => `${part}.${kind}` in starts);
    if (found.length) out[part] = Object.fromEntries(found.map(kind => [kind, entity(`${part}.${kind}`, run.entities[`${part}.${kind}`] ?? null, usual(part.endsWith("_other") ? "pig" : kind))]));
  }
  const yes = (name: string, kindsOf: readonly string[]) => { out[name] = Object.fromEntries(names.map(kind => [kind, kindsOf.includes(kind) ? "yes" : "no"])); };
  for (const row of ["dripleaf", "ore", "detector_rail", "arrow", "snowball", "potion", "wind_charge"]) yes(`${row} changes the block`, run.changed.filter(tag => tag.startsWith(`${row}.`)).map(tag => tag.slice(row.length + 1)));
  for (const phase of sculkPhases) yes(`sculk_sensor hears ${phase}`, run.sculk[phase] ?? []);
  for (const mob of Object.keys(mobs)) yes(`${mob} targets (pig: its usual prey)`, (run.hunted[mob] ?? []).map(kind => kind === "prey" ? "pig" : kind));
  for (const phase of ["button", "dig", "place"]) yes(`player can ${phase}`, run.players[phase]?.done ?? []);
  yes("player is pushed", Object.keys(run.players.push?.moved ?? {}));
  return out;
}

/** One value when every run agrees, or the values of all runs. */
export type Record3 = Record<string, Record<string, string | string[]>>;
export const combine = (runs: Summary[]): Record3 => Object.fromEntries(Object.entries(runs[0]!).map(([row, cells]) =>
  [row, Object.fromEntries(Object.keys(cells).map(kind => { const all = runs.map(run => run[row]![kind]!); return [kind, new Set(all).size === 1 ? all[0]! : all]; }))]));
/** Bubbles carry an entity up and down, and it is slow for a moment where it turns. So the speed at one tick does not tell "moved" from "keeps moving" (#1869). */
const sameInBubbles = (a: string, b: string) => a.replace("keeps moving", "moved") === b.replace("keeps moving", "moved");
/** The new run, with the recorded values where the recorded runs did not agree, for the pig, whose own steps and jumps vary, and where only the speed in the bubbles differs. */
export const settle = (run: Summary, recorded: Record3): Record3 => Object.fromEntries(Object.entries(run).map(([row, cells]) =>
  [row, Object.fromEntries(Object.entries(cells).map(([kind, value]) => {
    const before = recorded[row]?.[kind];
    return [kind, before !== undefined && (Array.isArray(before) || kind === "pig" || (row === "bubbles" && sameInBubbles(before, value))) ? before : value];
  }))]));
