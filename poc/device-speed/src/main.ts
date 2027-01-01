// Runs a fixed amount of work every tick and shows how long it took (#1932). Stable Script API only.
// The work mimics the heavy parts of a converted work (docs/findings/08-性能/1886-permitted-work-1-after-candidates.md).
import { DisplaySlotId, system, world, type Dimension, type Entity, type Player } from "@minecraft/server";

const TARGETS = 120, WARMUP = 60, WINDOW = 100, WINDOWS = 3;
const TYPE = "device_speed:target", GROUND = -61;

let dimension: Dimension;
let targets: Entity[] = [];
let ids: string[] = [];
let round = 0;
/** Keeps results in use, and lets every tick write new values. */
let sink = 0;

const text = "0123456789abcdef".repeat(16);

// A small tree of closures over string-keyed state, like the lines that the converted runtime prepares.
type Step = (state: Map<string, number>) => number;
const constant = (value: number): Step => () => value;
const read = (name: string): Step => state => state.get(name) ?? 0;
const add = (a: Step, b: Step): Step => state => (a(state) + b(state)) | 0;
const write = (name: string, value: Step): Step => state => { const result = value(state); state.set(name, result); return result; };
const when = (test: Step, then: Step): Step => state => test(state) % 2 === 0 ? then(state) : 0;
const program = Array.from({ length: 20 }, (_, i) => when(read(`v${i}`), write(`v${(i + 1) % 20}`, add(read(`v${i}`), constant(i * 2)))));
const state = new Map<string, number>();

/** `times` are sized so that each kind takes a few ms on the development machine. Changing a kind or its times breaks comparison with results.json. */
const kinds: { key: string; label: string; times: number; run(i: number): void }[] = [
  { key: "list", label: "エンティティの列挙", times: 30, run() { sink += dimension.getEntities({ type: TYPE }).length; } },
  { key: "entity", label: "ID で引いて位置を読む", times: 800, run(i) { sink += world.getEntity(ids[i % TARGETS]!)!.location.x; } },
  { key: "teleport", label: "テレポート", times: TARGETS, run(i) {
    targets[i]!.teleport({ x: 2.5 + i % 12, y: GROUND + 1 + round % 2, z: 2.5 + Math.floor(i / 12) });
  } },
  { key: "property", label: "動的プロパティの読み書き", times: 600, run(i) {
    const name = `device_speed:${i % 10}`;
    world.setDynamicProperty(name, text + (round * 600 + i));
    sink += (world.getDynamicProperty(name) as string).length;
  } },
  { key: "block", label: "ブロックの読み取り", times: 400, run(i) {
    if (dimension.getBlock({ x: i % 16, y: GROUND - i % 2, z: (i >> 4) % 16 })!.permutation.matches("minecraft:grass_block")) sink++;
  } },
  { key: "score", label: "スコアの読み書き", times: 400, run(i) {
    const objective = world.scoreboard.getObjective("device_speed_work")!, name = `#${i % 20}`;
    objective.setScore(name, (objective.getScore(name)! + 1) % 1000);
  } },
  { key: "command", label: "runCommand", times: 40, run() {
    sink += dimension.runCommand(`execute positioned 8 ${GROUND + 1} 8 if block ~ ~-1 ~ grass_block run scoreboard players add #command device_speed_work 1`).successCount;
  } },
  { key: "js", label: "JS の計算", times: 200, run() { for (const step of program) sink = (sink + step(state)) | 0; } },
];

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;
const wait = (ticks: number) => new Promise<void>(resolve => { system.runTimeout(resolve, ticks); });
const log = (row: object) => console.log(`DEVICE_SPEED ${JSON.stringify(row)}`);

let message = "§e計測の準備中";
function show(next: string): void {
  message = next;
  for (const player of world.getAllPlayers()) player.onScreenDisplay.setActionBar(message);
}

/** Entities load later than their chunk, so entities from an earlier session can appear at any time. Returns whether the count was already right. */
function prepareTargets(): boolean {
  const found = dimension.getEntities({ type: TYPE });
  if (found.length === TARGETS && ids.length === TARGETS && targets.every(target => target.isValid)) return true;
  for (const entity of found) entity.remove();
  targets = Array.from({ length: TARGETS }, (_, i) => dimension.spawnEntity(TYPE as "minecraft:pig", { x: 2.5 + i % 12, y: GROUND + 1, z: 2.5 + Math.floor(i / 12) }));
  ids = targets.map(({ id }) => id);
  return false;
}

/** Turns of `spin` in one ms. */
let turnsPerMs = 0;
function spin(turns: number): void {
  for (let i = 0; i < turns; i++) sink = (sink + Date.now()) | 0;
}
function calibrateSpin(): void {
  let start = Date.now(), turns = 0;
  for (const first = start; start === first;) start = Date.now();
  while (Date.now() < start + 20) { spin(10); turns += 10; }
  turnsPerMs = turns / 20;
}
/**
 * Starts the work of each tick at another point within a ms. Date.now() counts whole ms, so a kind shorter than 1 ms adds 0 in every tick
 * when its start always falls at the same point (#2149). Over 20 ticks the points cover the ms evenly, and the mean is the real time.
 */
const shiftStart = (tick: number) => spin(Math.round(turnsPerMs * (tick * 7 % 20) / 20));

/** One tick of work. Date.now() may be coarse, so only totals over many ticks are used for the kinds. */
function work(sums: number[]): number {
  round++;
  const start = Date.now();
  let from = start;
  kinds.forEach(({ times, run }, k) => {
    for (let i = 0; i < times; i++) run(i);
    const now = Date.now();
    sums[k]! += now - from;
    from = now;
  });
  return from - start;
}

interface Result { tickMs: number; jsMs: number; tps: number; /** µs per 100 operations */ per100: number[]; /** ms of each kind, as summed */ sums: number[] }

async function measure(): Promise<Result> {
  for (;;) {
    while (!prepareTargets()) await wait(20);
    const sums = kinds.map(() => 0), ticks: number[] = [];
    const start = Date.now();
    for (let i = 0; i < WINDOW; i++) { shiftStart(i); ticks.push(work(sums)); await wait(1); }
    const elapsed = Date.now() - start;
    if (!prepareTargets()) continue;
    return { tickMs: median(ticks), jsMs: sums.at(-1)! / WINDOW, tps: WINDOW * 1000 / elapsed, sums,
      per100: sums.map((sum, k) => sum * 1000 / WINDOW / kinds[k]!.times * 100) };
  }
}

const lines = ({ tickMs, jsMs, tps }: Omit<Result, "sums">) => `① 1 tick の仕事 ${tickMs} ms\n② うち JS の計算 ${jsMs.toFixed(1)} ms\n③ 速さ ${tps.toFixed(1)} TPS`;

function sidebar({ per100 }: Omit<Result, "sums">): void {
  const objective = world.scoreboard.getObjective("device_speed") ?? world.scoreboard.addObjective("device_speed", "100 回の時間（µs）");
  kinds.forEach(({ label }, k) => objective.setScore(label, Math.round(per100[k]!)));
  world.scoreboard.setObjectiveAtDisplaySlot(DisplaySlotId.Sidebar, { objective });
}

async function run(): Promise<void> {
  dimension = world.getDimension("overworld");
  while (!dimension.isChunkLoaded({ x: 0, y: GROUND, z: 0 })) await wait(20);
  const scores = world.scoreboard.getObjective("device_speed_work") ?? world.scoreboard.addObjective("device_speed_work");
  // getScore throws for a name that the scoreboard has never seen.
  for (let i = 0; i < 20; i++) scores.setScore(`#${i}`, 0);
  while (!prepareTargets()) await wait(20);
  calibrateSpin();
  // The warm-up does not shift its start. Its sums are only logged, to compare with the sums of the windows.
  const warmup = kinds.map(() => 0);
  for (let i = 0; i < WARMUP; i++) { work(warmup); await wait(1); }
  const results: Result[] = [];
  for (let i = 1; i <= WINDOWS; i++) {
    show(`§e計測中 ${i} / ${WINDOWS}（動かずに待つ）`);
    results.push(await measure());
  }
  const result: Omit<Result, "sums"> = { tickMs: median(results.map(r => r.tickMs)), jsMs: median(results.map(r => r.jsMs)), tps: median(results.map(r => r.tps)),
    per100: kinds.map((_, k) => median(results.map(r => r.per100[k]!))) };
  sidebar(result);
  show(`§a計測 終わり\n${lines(result)}`);
  log({ done: true, shown: message, players: world.getAllPlayers().length, ...result, windows: results.map(({ tickMs }) => tickMs),
    per100: Object.fromEntries(kinds.map(({ key }, k) => [key, Math.round(result.per100[k]!)])),
    sums: { warmup, windows: results.map(({ sums }) => sums) } });
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }: { player: Player; initialSpawn: boolean }) => {
  if (initialSpawn) player.teleport({ x: 8.5, y: GROUND + 1, z: 14.5 }, { rotation: { x: 0, y: 0 } });
});
world.afterEvents.worldLoad.subscribe(async () => {
  // Wait for a player, so that the work does not run while the client is still loading. A server without players needs the event below.
  while (!started && world.getAllPlayers().length === 0) await wait(20);
  await begin(100);
});
system.afterEvents.scriptEventReceive.subscribe(({ id }) => { if (id === "device_speed:start") void begin(0); });

let started = false;
async function begin(delay: number): Promise<void> {
  if (started) return;
  started = true;
  system.runInterval(() => show(message), 20);
  await wait(delay || 1);
  try { await run(); } catch (error) {
    show(`§c計測できなかった\n${error}`);
    log({ done: false, error: String(error) });
  }
}
