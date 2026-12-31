/** The one team of each holder, as saved: `[team, holders][]`. */
export type SavedTeams = [team: string, holders: string[]][];

/**
 * Teams and who is in them (#1976). As in Java's scoreboard a holder is in one team at most. Holders are named as in scores
 * (`scoreHolder`): the name of a player, the ID of another entity, or any other name.
 */
export class TeamState {
  readonly #members = new Map<string, Set<string>>();
  readonly #teamOf = new Map<string, string>();
  #changed = false;
  #known = false;
  /** Whether `team leave` gives how many it names, as the Java version of the world does (`teamLeaveCountsAll`). */
  leaveCountsAll = false;

  /** Whether there ever was a team: from then on the state is saved, also without any. */
  get known(): boolean { return this.#known; }
  get count(): number { return this.#members.size; }
  has(team: string): boolean { return this.#members.has(team); }
  size(team: string): number { return this.#members.get(team)?.size ?? 0; }
  of(holder: string): string | undefined { return this.#teamOf.get(holder); }

  // These tell whether anything changed.

  add(team: string): boolean {
    if (this.#members.has(team)) return false;
    this.#members.set(team, new Set());
    return this.#mark();
  }
  remove(team: string): boolean {
    const members = this.#members.get(team);
    if (!members) return false;
    for (const holder of members) this.#teamOf.delete(holder);
    this.#members.delete(team);
    return this.#mark();
  }
  empty(team: string): boolean {
    const members = this.#members.get(team);
    if (!members?.size) return false;
    for (const holder of members) this.#teamOf.delete(holder);
    members.clear();
    return this.#mark();
  }
  /** Move the holder into an existing team, out of the one it was in. */
  join(holder: string, team: string): boolean {
    const members = this.#members.get(team);
    if (!members || members.has(holder)) return false;
    this.leave(holder);
    members.add(holder);
    this.#teamOf.set(holder, team);
    return this.#mark();
  }
  leave(holder: string): boolean {
    const team = this.#teamOf.get(holder);
    if (team === undefined) return false;
    this.#teamOf.delete(holder);
    this.#members.get(team)!.delete(holder);
    return this.#mark();
  }

  snapshot(): SavedTeams {
    return [...this.#members].map(([team, holders]): SavedTeams[number] => [team, [...holders].sort()]).sort(([a], [b]) => a < b ? -1 : 1);
  }
  /** Fill an empty state with what `snapshot` gave. */
  restore(saved: unknown): void {
    const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
    if (!Array.isArray(saved)) throw Error("invalid teams");
    for (const entry of saved as unknown[]) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || !strings(entry[1]) || !this.add(entry[0])) throw Error("invalid teams");
      for (const holder of entry[1]) if (this.of(holder) !== undefined || !this.join(holder, entry[0])) throw Error("invalid teams");
    }
    this.#known = true;
  }
  /** Whether anything changed since the last `takeChanged`. */
  get changed(): boolean { return this.#changed; }
  takeChanged(): boolean { const {changed} = this; this.#changed = false; return changed; }
  #mark(): true { this.#known = this.#changed = true; return true; }
}
