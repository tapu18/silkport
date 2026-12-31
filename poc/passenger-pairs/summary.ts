import type { BedrockRun, Held, Look, Row } from "./bedrock.ts";
import type { JavaRow } from "./java.ts";
import { mobs, nameOf, pairs, type Vec } from "./layout.ts";

// What the runs agree on. Places and speeds of moving mobs, and where a freed shulker goes, are only in the raw records (RIDE_RAW).

const height = (at: Vec) => Number(at[1].toFixed(2)) + 0;
const beside = (at: Vec) => Number(Math.hypot(at[0], at[2]).toFixed(2)) + 0;
const same = (a: Vec, b: Vec) => a.every((n, i) => Math.abs(n - b[i]!) < 0.01);

/** One text for each rider. */
export function summarizeJava(rows: Record<string, JavaRow>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(rows).map(([name, row]) => {
    const [vehicle, ...above] = name.split(" < "), shulkers = above.join(" + ").split(" + ");
    return [name, row.settled!.map((_, k) => {
      const see = (phase: string) => row[phase]![k]!, rest = see("settled").at;
      if (!rest) return "not summoned";
      const watched = Object.keys(row).filter(phase => /^(next|settled|watch\d|moved|moved_next|moved_later|restarted)$/.test(phase));
      if (!watched.every(phase => see(phase).onVehicle && see(phase).onPassengers)) return "leaves";
      const moving = watched.filter(phase => !same(see(phase).at!, rest)), freed = !see("killed").onVehicle;
      return [`height ${height(rest)}`, beside(rest) && `beside ${beside(rest)}`, moving.length ? `moves at ${moving}` : "follows",
        // Mobs turn by themselves, so the turn of the `tp` cannot be told.
        !mobs.some(mob => vehicle!.endsWith(mob)) && (see("moved").yaw === 90 ? "turns with tp" : "does not turn with tp"),
        freed ? "free when killed" : see("killed_later").onVehicle ? "stays on what it rides" : "on the corpse for a while",
        // A corpse carries its riders on when the mob was moving, and shulkers leave.
        !see("killed_later").onVehicle && shulkers[k] !== "shulker" && !mobs.some(mob => vehicle!.endsWith(mob)) && `then height ${height(see("killed_later").at!)}`].filter(Boolean).join(", ");
    })];
  }));
}

export function summarizeBedrock(run: Record<string, Row>): Record<string, string[]> {
  return Object.fromEntries(pairs.map(pair => {
    const row = run[nameOf(pair)]!;
    return [nameOf(pair), pair.riders.map((rider, k) => {
      const see = (look: Look[] | undefined) => look?.[k];
      const kept = [row.next, row.settled, row.moved, row.movedNext, row.movedLater, row.restarted].map(see);
      const settled = see(row.settled);
      if (settled?.on !== true) return row.added![k] === "no seat" ? "no seat" : `refused (${row.added![k]})`;
      if (!kept.every(look => look?.on === true)) return "leaves";
      const lower = pair.stack && k > 0;
      // Where riders leave a corpse varies: mostly at its feet, now and then at the height of the seat.
      const later = see(row.killedLater), stand = rider !== "shulker" && !mobs.includes(pair.vehicle);
      return [`height ${height(settled.at)}`, beside(settled.at) && `beside ${beside(settled.at)}`,
        !lower && (Math.abs(see(row.moved)!.at[1] - settled.at[1]) < 0.01 ? "tp at once" : Math.abs(see(row.movedNext)!.at[1] - settled.at[1]) < 0.01 ? "tp a tick late" : "tp later"),
        !lower && (see(row.movedLater)!.yaw === 90 ? "turns with tp" : "does not turn with tp"),
        see(row.killedNext)?.on === true ? later?.on === true ? "stays on what it rides" : "on the corpse for a while" : "free when killed",
        see(row.killed)?.on === "unreadable" && "vehicle unreadable at the kill",
        stand && later && later.on !== true && `then height ${Math.round(later.at[1])}`].filter(Boolean).join(", ");
    })];
  }));
}

export const summarizeHeld = (held: Record<string, Held>): Record<string, string> => Object.fromEntries(Object.entries(held).map(([name, {before, after, seated}]) =>
  [name, `${before > 1 ? "goes away" : "at most a step behind"} within a tick, ${after === 0 ? "exact" : "not exact"} once put back${seated === undefined ? "" : seated ? ", stays seated" : ", leaves the seat"}`]));
