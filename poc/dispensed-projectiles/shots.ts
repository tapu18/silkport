// #2079: what the dispensers of both editions shoot, and how a flight is summed up.
export type Vec = [number, number, number];
export const items = ["splash_potion", "lingering_potion", "experience_bottle", "arrow", "snowball", "egg", "fire_charge", "wind_charge", "firework_rocket"] as const;
export type Item = typeof items[number];
export type Facing = "east" | "up" | "down";
/** Each dispenser shoots once in a round. */
export const rounds = 8, period = 60;
const copies = 3;
/** The top of the floor is at y = -60. Sideways shots start with their dispenser 3 blocks above it and end at a wall. */
export const floor = -60, wall = 56;
const columns: Record<Facing, [x: number, y: number]> = {up: [4, -60], down: [10, -50], east: [16, -57]};
export interface Site { item: Item; facing: Facing; at: Vec }
export const sites: Site[] = (Object.keys(columns) as Facing[]).flatMap(facing => items.flatMap((item, row) =>
  Array.from({length: copies}, (_, copy): Site => ({item, facing, at: [columns[facing][0], columns[facing][1], 4 + 2 * (row * copies + copy)]}))));

/** Places at the end of each tick, the first one in the tick of the shot. */
export interface Flight { path: Vec[]; /** Where it hit, when the edition tells. */ hit?: Vec }
export const siteOf = ([x, y, z]: Vec): Site | undefined => {
  const from = ({at}: Site) => Math.hypot(x - at[0] - 0.5, y - at[1] - 0.5, z - at[2] - 0.5);
  const near = sites.reduce((a, b) => from(a) <= from(b) ? a : b);
  return from(near) < 4 ? near : undefined;
};
const axis = {east: 0, up: 1, down: 1}, sign = {east: 1, up: 1, down: -1};
const round = (n: number) => Math.round(n * 1000) / 1000;
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const spread = (list: number[]) => Math.sqrt(mean(list.map(n => (n - mean(list)) ** 2)));
const sums = (list: number[]) => ({mean: round(mean(list)), sd: round(spread(list)), min: round(Math.min(...list)), max: round(Math.max(...list))});

export interface Summary {
  shots: number;
  /** Blocks along the dispenser from its middle to the place after the first tick. */
  first: ReturnType<typeof sums>;
  /** Blocks that it moves along the dispenser in the second tick. */
  speed: ReturnType<typeof sums>;
  /** Standard deviation of the other two directions in the second tick. */
  aside: number;
  /** Upwards in the second tick, of sideways shots. */
  rise?: ReturnType<typeof sums>;
  /** Sideways shots: blocks from the middle of the dispenser to where they end, along and across, and the share that reached the wall. */
  reach?: ReturnType<typeof sums>; across?: ReturnType<typeof sums>; atWall?: number; ticks?: ReturnType<typeof sums>;
  /** Upward shots that fall again: the highest place above the middle of the dispenser. */
  top?: ReturnType<typeof sums>;
}

/** Where a path meets the floor or the wall. Java does not tell it, so the last move goes on in a straight line. */
function end(path: Vec[]): Vec {
  const last = path.at(-1)!, before = path.at(-2) ?? last, move = last.map((n, i) => n - before[i]!) as Vec;
  const parts = [move[1] < 0 ? (floor - last[1]) / move[1] : Infinity, move[0] > 0 ? (wall - last[0]) / move[0] : Infinity].filter(t => t >= 0);
  const part = Math.min(1.5, ...parts);
  return last.map((n, i) => n + move[i]! * part) as Vec;
}

export function summarize(flights: Flight[]): Record<string, Summary> {
  const groups = new Map<string, {site: Site; flight: Flight}[]>();
  for (const flight of flights) {
    const site = siteOf(flight.path[0]!);
    if (!site) continue;
    const key = `${site.item} ${site.facing}`;
    groups.set(key, [...groups.get(key) ?? [], {site, flight}]);
  }
  const out: Record<string, Summary> = {};
  for (const {item, facing} of sites) {
    const key = `${item} ${facing}`, group = groups.get(key);
    if (!group || out[key]) continue;
    const a = axis[facing], others = [0, 1, 2].filter(i => i !== a), moving = group.filter(({flight}) => flight.path.length > 1);
    const step = (i: number) => moving.map(({flight: {path}}) => path[1]![i]! - path[0]![i]!);
    const summary: Summary = {
      shots: group.length,
      first: sums(group.map(({site, flight}) => (flight.path[0]![a]! - site.at[a]! - 0.5) * sign[facing])),
      speed: sums(step(a).map(n => n * sign[facing])),
      aside: round(Math.sqrt(mean(others.map(i => spread(step(i)) ** 2)))),
    };
    if (facing === "east") {
      const ends = group.map(({site, flight}) => (flight.hit ?? end(flight.path)).map((n, i) => n - site.at[i]! - 0.5) as Vec);
      summary.rise = sums(step(1));
      summary.reach = sums(ends.map(([x]) => x));
      summary.across = sums(ends.map(([, , z]) => z));
      summary.atWall = round(ends.filter(([x]) => x > wall - columns.east[0] - 1.5).length / ends.length);
      summary.ticks = sums(group.map(({flight}) => flight.path.length));
    }
    if (facing === "up" && !["fire_charge", "wind_charge"].includes(item)) summary.top = sums(group.map(({site, flight}) => Math.max(...flight.path.map(([, y]) => y)) - site.at[1] - 0.5));
    out[key] = summary;
  }
  return out;
}
