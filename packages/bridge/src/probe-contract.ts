// ゲーム内のプローブ（packages/runtime-host/src/probe/）と Node 側で共有する型（#968）。
// ゲーム内の型検査にも入るため、型だけを書き、Node の型や他のモジュールを参照しない。

export type RuntimeStep = { run: string } | { ticks: number } | { restart: true };

/** Scores and storage IDs a snapshot reports, on a console line that starts with `mark`. */
export interface SnapshotConfig {
  mark: string;
  scores: string[];
  storage: string[];
}

export interface ActionsConfig extends SnapshotConfig {
  steps: RuntimeStep[];
  restartMark: string;
  /** World dynamic property that keeps the next step across a restart. */
  stepProperty: string;
  /** Wait for the `je2be_scenario:players_ready` script event. */
  waitPlayers: boolean;
  /** Wait for the observed area on the first start too, not only after a restart. */
  waitFirstStart: boolean;
  /** Run the actions of one gap as the product runs a tick: it leaves lines out and reuses reads, also between them (#1517, #2081). Otherwise each action reads everything again. */
  inTick: boolean;
}

/**
 * `smoke:corpus` and `handoff:worlds` (#1300). With `player`, the observation waits for that player and, after the
 * window, reports its inventory and clicks up to `clicks` interactions.
 */
export interface SmokeConfig {
  marker: string;
  ticks: number;
  player?: string;
  clicks?: number;
  /** After the window, the player does these in order until the runtime stops (#1520). */
  actions?: PlayerAction[];
  /** The parts of `actions` that "play", "playSkip" and "playSkipTimed" tell apart, in order (#1836). */
  sections?: ActionSection[];
  /** Replaces the stage timing by one measurement of `tools/tick-profile.ts` (#1443). */
  profile?: ProfileMode;
}

/** Comparison of what the runtime reuses with what it reads again (#1517): the starts of its console lines, and the script event that asks for the counts. */
export interface ReuseConfig { mismatch: string; counts: string; request: string }

/** The measurements of `packages/runtime-host/src/probe/tick-profile.ts`. */
export type ProfileMode = "plain" | "lines" | "calls" | "capacity" | "unchanged" | "skip" | "skipTimed" | "skipCheck" | "interpreted" | "heavy" | "play" | "playSkip" | "playSkipTimed";
/** Steps of the operations from the 0-based `from` up to the next section. */
export interface ActionSection { name: string; from: number }
/** Leaving out function lines that would change nothing (#1593): the counts of `line-skips.ts`, and mismatches of a check. */
export interface SkippedLines { counts: Record<string, unknown>; mismatches: string[]; /** Mean µs of single steps, measured after the window. */ steps?: Record<string, number> }
/** `off` runs every line, `check` also compares those that would be left out, and `skip` keeps what the product does. Each answers the counts. */
export type SkipSwitch = "off" | "skip" | "check";
/** What the "skip-lines" probe answers: `on` is false when nothing is left out, and then there are no counts. */
export interface SkipAnswer { on: boolean; [count: string]: unknown }
export interface SkipConfig { mode: SkipSwitch; mismatch: string; counts: string; request: string }
/** Functions run as closures (#1627): `kinds` and `reasons` count lines, `refused` the functions that stay interpreted. */
export interface ClosureCounts { on: boolean; /** Calls from the interpreter. */ entered: number; assembled: number; /** Expansions of macro functions (#1856). */ expansions: number; /** Calls of macro functions that found their expansion, and that made one. */ macros: { reused: number; made: number; lines: number }; kinds: Record<string, number>; reasons: Record<string, number>; refused: Record<string, number> }
/** `on: false` interprets every function; `true` keeps the closures of the product and only answers the counts. */
export interface ClosuresConfig { on: boolean; counts: string; request: string }
/** One kind of host operation, summed over the window. `repeated`: the same arguments earlier in the tick; `unchanged`: and no changing operation in between. */
export interface HostCalls { ms: number; calls: number; repeated: number; repeatedMs: number; unchanged: number; unchangedMs: number; changing: boolean }
/** One member of a Script API class. `repeated`: the same object and arguments earlier in the tick; `marker`: on a marker entity; `core`: outside every host operation, such as an entity's position. */
export interface ApiCalls { ms: number; calls: number; repeated: number; repeatedMs: number; marker: number; markerMs: number; core: number; coreMs: number }
/** The time between ticks, in ms, when a script callback is busy for `busy` ms in each. */
export interface CapacityLevel { busy: number; mean: number; median: number; p95: number }
/** Lines, and their own ms in interpretation, host reads and writes. */
export type LineTotals = Record<string, [count: number, core: number, read: number, write: number]>;
/** Function lines compared with the same line, caller's context and place in the order one tick before (#1518). Sums over `ticks`. */
export interface UnchangedLines {
  ticks: number;
  lines: number;
  /** Spent by the measurement itself, not in any other number. */
  probeMs: number;
  /** runTick outside every function line. */
  outside: [core: number, read: number, write: number];
  /**
   * By class: "new" (not run in the previous tick), "changed" (read something else), "diverged" (read the same, but returned
   * or wrote something else) and "same <effect>", where the effect is "none", "write", "once" (a sound, a new entity) or "random".
   */
  strict: LineTotals;
  loose: LineTotals;
  /** As `strict`, but a "same none" line that read something written since it last ran, even with the same value, is "touched". */
  kept: LineTotals;
  /** The "touched" lines by what was written. */
  touchedBy: LineTotals;
  /** ms of the "same none" lines whose called lines are all "same none" too. */
  subtree: [strict: number, loose: number, kept: number];
  /** "<level> <kind of the first different read>" */
  changedBy: LineTotals;
  /** "<level> <command>" */
  diverged: LineTotals;
  /** "<command> <class>", strict */
  commands: LineTotals;
  /** "<level> <function> <class>", without loose */
  functions: LineTotals;
  /** Distinct things read, by kind. */
  reads: Record<string, number>;
  /**
   * The later ticks of the window, in which only the time of each line was taken: the ms of a line are shared among the
   * classes that it had while it was recorded. "unrecorded" lines did not run then. Use these for shares of runTick.
   */
  timed: {
    ticks: number; median: number; outside: number;
    strict: Record<string, [count: number, ms: number]>; loose: Record<string, [count: number, ms: number]>; kept: Record<string, [count: number, ms: number]>;
    /** As `subtree`. */
    tree: [strict: number, loose: number, kept: number];
  };
  /** Mean µs of asking Bedrock whether something changed, after the window. */
  checks?: Record<string, number>;
}
/** The ticks whose runTick took more than `limit` ms, apart from the others (#1833). */
export interface HeavyTicks {
  limit: number;
  /** runTick of every tick of the window, in ms. */
  series: number[];
  /** Exclusive ms and calls by "<function>:<line> <part>", summed over the heavy ticks. */
  lines: TickLines;
  /** The form of each of those lines without names (`probe/line-shape.ts`). */
  shapes: Record<string, string>;
  /** Commands the core ran in the heavy ticks, and in the others. */
  instructions: [heavy: number, others: number];
}
/** The ticks of one section of the operations (#1836). */
export interface PlaySection {
  name: string;
  /** From the first runTick of the section to the first of the next one. */
  ms: number;
  /** runTick in ms of the ticks without timing, and of those with it. They are chosen at random, half of each. */
  plain: number[];
  timed: number[];
  /** Exclusive ms and calls by "<function>:<line> <part>", summed over the timed ticks up to the peak limit, and over the others. */
  usual: TickLines;
  peaks: TickLines;
  /** Commands the core ran in the timed ticks, likewise. */
  instructions: [usual: number, peaks: number];
  /** "playSkip", "playSkipTimed": the counts of `line-skips.ts`. */
  skipped?: Record<string, unknown>;
}
export interface PlayTicks {
  /** Ticks over this many ms are peaks. */
  peak: number;
  sections: PlaySection[];
  /** As in `HeavyTicks`. */
  shapes: Record<string, string>;
}
export interface TickProfile {
  /** "play", "playSkip", "playSkipTimed" */
  play?: PlayTicks;
  /** "heavy" */
  heavy?: HeavyTicks;
  /** "lines": exclusive ms and calls by "<function> <part>", summed over the window. */
  lines?: TickLines;
  /** "calls" */
  host?: Record<string, HostCalls>;
  /** Delegated commands by name and target selector. */
  forms?: TickLines;
  /** `readEntityField` by key. */
  fields?: TickLines;
  /** Commands the core ran in the window. */
  instructions?: number;
  /** Mean µs of single operations, measured after the window. */
  singles?: Record<string, number>;
  api?: Record<string, ApiCalls>;
  /** Script API members that could not be watched. */
  fixed?: string[];
  /** Entities by type after the window. */
  entities?: Record<string, number>;
  /** getEntities calls of the window by dimension and query, with the ms of one before and after every marker is removed. */
  enumerations?: { kind: string; count: number; withMarkers: number; withoutMarkers: number }[];
  /** "unchanged" */
  unchanged?: UnchangedLines;
  /** Every mode. */
  closures?: ClosureCounts;
  /** "skip", "skipTimed", "skipCheck" */
  skipped?: SkippedLines;
  /** "capacity" */
  capacity?: CapacityLevel[];
}

/** What the smoke probe reports at the end of the window, on the `stats` line (#1300). */
export interface SmokeStats {
  /** Functions loaded, and distinct ones that started by the end of each phase (cumulative). */
  functions: number;
  started: { startup: number; load: number; tick: number };
  advancements: { defined: number; completed: number };
  /** runTick of each tick of the window, in ms at 1 ms resolution, by Date.now(). */
  runTick: { ticks: number; median: number | null; p95: number | null; max: number | null; over50: number };
  /** The same ticks from the start of runTick to the end of the state commit; ticks that stopped are absent (#1302). */
  withCommit?: SmokeStats["runTick"];
  /** The most branches one execution charged in the tick window, to compare with the tick branch budget. */
  maxBranches: number;
  /** Real time and game ticks (`system.currentTick`) from the start of the tick phase to the end of the window (#1313). */
  window?: { ms: number; ticks: number };
  /** Stage timing of runTick summed over the window (#1313): session methods and host operations by call path. */
  stages?: TickStages;
  /** Host operations in the window by the calling function's probe number: "fn-<n> <operation>" (#1313). */
  hostByFunction?: TickStages;
  /** Distinct blocks that readBlockNbt read per tick of the window: the sum over the ticks and the most in one tick (#1313). */
  blockNbtBlocks?: { sum: number; max: number };
}

export interface SmokeItem { slot: number; item: string; amount: number; canDestroy: number; canPlaceOn: number; named: boolean; lore: boolean }

/** One click of `handoff:worlds`'s player run. Function ids are the probe's numbers, not the map's names. */
export interface SmokeClick {
  /** Index of the interaction among the candidates: those with a tag a right-click advancement names, then the nearest. */
  candidate: number;
  named: boolean;
  distance: number;
  found: boolean;
  /** How the click reached the runtime: GameTest's interactWithEntity, or an injected call to the event's handler. */
  via: "gametest" | "injected" | null;
  completed: number;
  rewards: string[];
  rewardsStarted: string[];
  started: number;
  /** The player's inventory after the click. */
  inventory?: SmokeItem[];
  error?: string;
}

/**
 * One step of a work's operations (`handoff:worlds --actions`, #1520). `ticks` is how long the runtime is watched after it.
 * `press` right-clicks a button or a lever, by the line of sight if nothing is in the way (`ActionInput`), `stand` stays on a pressure plate for `hold` ticks and steps off, and the
 * clicks are on the interaction entity nearest to `at`. `break` hits a block with the held item until it is gone, `hold`
 * takes an item of the hotbar in hand. With `land`, a move fails unless the player stands there afterwards. `expect` does
 * nothing in the world: it fails unless the work's own state says so within `ticks` (#1595).
 *
 * `walk` goes to `to` in a straight line. `throw` drops `count` of the held item, `use` right-clicks a block with it, and
 * `put` and `take` move items between the inventory and a container. `hit` strikes the nearest entity of a Bedrock type,
 * waiting up to `ticks` for it to come within reach (#1732). `sneak` sneaks on the spot for `hold` ticks and stands up (#1607).
 * `use_item` right-clicks the air with the held item, and `pack` puts items of the inventory into a bundle there (#1608).
 * A `move` also tells whether the player could have walked there (`MoveRoute`), unless `route` is false: for a place where the
 * work itself takes the player (#1787).
 * With `scene`, the step and those after it belong to that riddle or stage of the work, for the counts of `handoff.md` (#1866).
 * `crawl` lies down, and stands up again with `on: false`: a simulated player does not lie down by itself under a low ceiling (#1609).
 */
export type BlockFace = "up" | "down" | "north" | "south" | "west" | "east";
/** One block, or the block of a Bedrock type that is nearest to the player between two corners, for a work that puts it at a random place (#1745). */
export type BlockSpot = { at: [x: number, y: number, z: number] } | { block: string; from: [x: number, y: number, z: number]; to: [x: number, y: number, z: number] };

/** What the work's own state is at one moment. */
export type WorkState =
  /** `key` is an entry at the root of the storage, or the names (in a list, the numbers from 0) on the way to a deeper one joined with dots. */
  | { storage: string; key: string; value: number | string }
  /** `score` is the holder's name, such as a fake player's. */
  | { score: string; objective: string; value: number }
  /** `block` is a Bedrock block type. */
  | { at: [x: number, y: number, z: number]; block: string };

/** With `when`, the step is passed over, without a tick, unless all of it is so at that moment: for a work that draws its answers at random (#1717). */
export type PlayerAction = { label?: string; scene?: string; ticks: number; when?: WorkState[] } & (
  | { do: "move"; to: [x: number, y: number, z: number]; dimension?: "overworld" | "nether" | "the_end"; land?: boolean; route?: false }
  | { do: "press" } & BlockSpot
  | { do: "break"; at: [x: number, y: number, z: number] }
  /** `entity` is a Bedrock selector. The player looks at the middle of the nearest match. */
  | { do: "look"; at: [x: number, y: number, z: number] }
  | { do: "look"; entity: string }
  /** Waits up to `ticks` for the player's death first. */
  | { do: "respawn" }
  | { do: "stand"; at: [x: number, y: number, z: number]; hold: number }
  | { do: "right_click" | "left_click"; at: [x: number, y: number, z: number] }
  /** The interaction beside the nearest entity with the tag, for a work whose own choice, such as an opponent's, decides where. */
  | { do: "right_click"; tag: string }
  | { do: "hold"; item: string }
  | { do: "sneak"; hold: number }
  | { do: "crawl"; on: boolean }
  | { do: "use_item"; toward?: [x: number, y: number, z: number] }
  | { do: "pack"; item: string; count: number }
  | { do: "walk"; to: [x: number, y: number, z: number] }
  | { do: "throw"; count: number; toward?: [x: number, y: number, z: number] }
  | { do: "use"; face: BlockFace } & BlockSpot
  /** `slot` is the container's. With `swap`, what `put` finds in the slot comes to the inventory in the same tick, as a click with the item on the cursor does. */
  | { do: "put" | "take"; at: [x: number, y: number, z: number]; item: string; count: number; slot?: number; swap?: boolean }
  /** With `at`, only an entity within 1 block of it. With `toward`, the player looks there, and hits when the entity crosses the line of sight. */
  | { do: "hit"; type: string; at?: [x: number, y: number, z: number]; toward?: [x: number, y: number, z: number] }
  /**
   * Opens a crafting table, takes `uses` out of the inventory and puts `count` of `item` there, as a client's craft changes
   * it. No API reaches the grid, so nobody checks that a recipe allows it (#1717).
   */
  | { do: "craft"; uses: Record<string, number>; item: string; count: number } & BlockSpot
  | { do: "expect" } & WorkState
  | { do: "wait" }
  | { do: "jump" });

/**
 * Whether GameTest's path search leads from where the player was just before a `move` to its destination (#1787). It walks,
 * steps up 1 block, drops 3 and swims, and never jumps a gap, climbs, crawls or opens a door (poc/navigation-path), so
 * `none` is a place for a person to look at, not a fault.
 */
export interface MoveRoute {
  from: [x: number, y: number, z: number];
  /** `far`: more than 16 blocks, where the search does not go. `air`: the player was not on the ground. `dimension`: another one. */
  way: "found" | "none" | "far" | "air" | "dimension";
  /** Of `none`: the last block of the way that leads nearest. Absent when the search gave no way at all. */
  end?: [x: number, y: number, z: number];
}

/**
 * How an operation got to its target, which GameTest's own inputs reach through anything (#1837, #1866). It is what a
 * simulated player's line of sight does, not what a real client can do.
 */
export interface ActionInput {
  /**
   * Of a `press` and a `left_click`: the ray from the head (`SimulatedPlayer.interact`, `attack`) reached it. Otherwise
   * `interactWithBlock` or `attackEntity` did.
   */
  ray?: boolean;
  /**
   * The Bedrock type of the entity or block that the line of sight to the target meets first. A `press` can miss without
   * one: the ray ends after 6 blocks, and that of a `left_click` after 3. Of a `use`, the block's own type when the player is not on the side of the face.
   * "unknown" when it could not be looked for.
   */
  blocked?: string;
  /** The target was farther from the head than the ray of `SimulatedPlayer.interact` goes, 6 blocks, or for a `hit` than that of `attack`, 3 blocks. */
  far?: true;
  /** Of a `right_click`: GameTest's click changed no advancement, so the click was handed to the runtime. */
  injected?: boolean;
}

/** What happened from the start of one action to the end of its `ticks`. */
export interface ActionResult {
  index: number;
  /** The player could do it. `error` says why not. */
  done: boolean;
  error?: string;
  /** Its `when` did not hold, so nothing was done. `done` is true. */
  skipped?: true;
  /** The runtime stopped. No later action runs. */
  stopped: boolean;
  /** runTick of the ticks in between, in ms. */
  runTick: { ticks: number; max: number | null; over50: number };
  /** Functions that had not started before. */
  started: number;
  /** Function lines that had not failed before, by code and fixed reason (#1283). */
  failedLines: Record<string, number>;
  /** The player's position afterwards. */
  position?: [x: number, y: number, z: number];
  /** Of a `move` and a `stand`, which teleport. */
  route?: MoveRoute;
  /** Of an operation on a block or an entity, and a `look` at an entity, that was done. */
  input?: ActionInput;
}

/** Each probe module and the constant `PROBE_CONFIG` it is built with. */
export interface ProbeConfigs {
  /** `lines` also times every function line, which slows the tick, and keeps the ticks of at least so many instructions (#1242). `budget` replaces the default execution budget inside ticks. */
  "runtime-probe": { sampleLimit: number; lines?: number; budget?: { instructions: number; depth: number; branches: number } };
  "smoke-corpus": SmokeConfig;
  "load-tick": SnapshotConfig & { ticks: number };
  "tick-end": SnapshotConfig & { ticks: number };
  "runtime-actions": ActionsConfig;
  "reuse-check": ReuseConfig;
  "skip-lines": SkipConfig;
  "closures": ClosuresConfig;
}

/** Requests of `runtime-probe`, sent as the message of `scriptevent je2be:probe`. */
export type ProbeRequest = { id: number } & (
  | { op: "get"; keys: string[] }
  | { op: "stateIndex" }
  | { op: "storage"; ids: string[] }
  | { op: "interact"; name: string; tag: string }
  | { op: "tickCost"; take: number }
  | { op: "set"; entries: [key: string, value: string | number | boolean | null][] }
  | { op: "put"; key: string; char: string; length: number }
  | { op: "keys"; prefix: string }
  | { op: "bytes" }
  | { op: "fill"; from: number; to: number; char: string; length: number }
  | { op: "check"; from: number; to: number; length: number });

/**
 * [Date.now() at the tick callback, runTick ms, the rest up to the state commit ms] (1 ms resolution), then what the
 * runtime's executions charged since the previous commit, including launches from command blocks (#1135): instructions,
 * branches, and the most branches of one execution, which is what the branch budget limits.
 */
export type TickSample = [start: number, run: number, commit: number, instructions: number, branches: number, maxBranches: number];
/** Exclusive ms and calls inside runTick, by "<function>:<line> <part>" (#1242). The parts add up to runTick. */
export type TickLines = Record<string, [ms: number, calls: number]>;
/** Inclusive ms and calls of timed session methods inside runTick, by call path (#770). */
export type TickStages = Record<string, [ms: number, calls: number]>;
