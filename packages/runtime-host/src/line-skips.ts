import type { BedrockBlockCheck, CommandIR, EntityHint, Execution, ExecutionContext, ExecutionHost, LineObserver, NbtTag, Outcome, RuntimeEntity, RuntimeState } from "@je2be/core/host";
import { itemFields } from "./dropped-item.ts";
import { usesPosition } from "./line-source.ts";
import type { DirectReads, PositionWatch } from "./direct-reads.ts";
import type { SelectionObserver } from "./selected-targets.ts";

// Leave out function lines that would change nothing (#1593). On in every converted world (#1881).
//
// A line that changed nothing is kept with everything it read. A write drops the lines that read what it changed, and the
// lines that called them, so a kept line costs one lookup. Whether a line is left out is decided when its turn comes: the
// order within the tick stays. Only lines that changed nothing are kept, so nothing has to be written in their place.
//
// Between ticks Bedrock and players change things without telling, and so do some operations within one. What the kept
// lines read of the world is then read again, but only once a line that relies on that kind of thing may be left out.
//
// Keeping a line costs time too: noting what it reads, and comparing that later. Each line has a balance, from which its
// records pay and to which every use of them adds. A line that is out of balance runs without a record for a while (#1832).
// Listing the entities serves all lines at once, so all of them are paused when together they do not pay for it.

/** One thing that lines read. */
class Cell {
  readonly readers = new Set<Kept>();
}
/** One thing that can change without the runtime: `read` gives what the readers saw, to compare. */
class WorldCell extends Cell {
  readonly read: () => unknown;
  seen: unknown;
  /** Not compared any more, because no kept line depends on it. The next reader takes the current value. */
  stale = true;
  /** Only the runtime writes it, so a new tick does not make it doubtful. */
  readonly own: boolean;
  /** What is read, for the counts. */
  readonly kind: string;
  /** Of a block: dimension and position. */
  readonly place: readonly [string, number, number, number] | undefined;
  /** Of a block condition that Bedrock is asked for directly (#1878): what it names, and its place as a key. */
  check: {readonly predicate: BedrockBlockCheck; readonly at: string} | undefined;
  /** Of a position that Bedrock is asked for directly. */
  position: {readonly watch: PositionWatch; readonly read: () => RuntimeEntity | undefined} | undefined;
  constructor(kind: string, read: () => unknown, own = false, place?: WorldCell["place"]) { super(); this.kind = kind; this.read = read; this.own = own; this.place = place; }
}
/**
 * A top-level key of a storage, or with key "" the whole storage. Lines write a value for the next ones and another one
 * right after it, so that a value comes back every tick: records remember which value they saw instead of being dropped.
 */
class StorageCell {
  readonly #current: () => NbtTag | undefined;
  readonly #versions = new Map<string, number>();
  #count = 0;
  #version = 0;
  written = true;
  /** How often the value was spelled out, over all cells. */
  readonly #spelled: () => void;
  constructor(current: () => NbtTag | undefined, spelled: () => void) { this.#current = current; this.#spelled = spelled; }
  /** The same number for the same value. */
  get version(): number {
    if (!this.written) return this.#version;
    this.written = false;
    this.#spelled();
    const value = spell(this.#current());
    let version = this.#versions.get(value);
    if (version === undefined) {
      if (this.#versions.size === VERSIONS) this.#versions.clear();
      this.#versions.set(value, version = ++this.#count);
    }
    return this.#version = version;
  }
}
const VERSIONS = 64;
const spell = (tag: NbtTag | undefined): string => {
  if (!tag) return "";
  const {type, value} = tag as {type: string; value: unknown};
  if (value instanceof Map) { let text = "{"; for (const [key, item] of value as Map<string, NbtTag>) text += `${JSON.stringify(key)}:${spell(item)},`; return `${text}}`; }
  if (type === "string") return JSON.stringify(value);
  if (type === "list") {
    const items = Array.isArray(value) ? value as NbtTag[] : undefined;
    if (items) { let text = "["; for (const item of items) text += `${spell(item)},`; return `${text}]`; }
  }
  return `${type} ${typeof value === "object" ? String(encode(value)) : String(value)}`;
};
class QueryCell extends Cell {
  readonly tags: readonly string[];
  readonly without: readonly string[];
  readonly type: string | undefined;
  constructor(hint: EntityHint | undefined) {
    super();
    this.tags = hint?.tags ?? [];
    this.without = hint?.without ?? [];
    this.type = hint?.playersOnly ? "minecraft:player" : hint?.type;
  }
  /** Whether an entity is in the answer, whatever it has of `ignored`. */
  matches({type, tags}: Known, ignored?: string): boolean {
    return (this.type === undefined || this.type === type) && this.tags.every(tag => tag === ignored || tags.includes(tag))
      && !this.without.some(tag => tag !== ignored && tags.includes(tag));
  }
}

/** What is kept of one line in one context. */
class Kept {
  readonly line: Line;
  readonly context: ExecutionContext;
  /** Called from a command-block chain, which can run a block condition as a command. */
  readonly chain: boolean;
  readonly cells = new Set<Cell>();
  /** Lines that called this one, and those that it called, when either was kept. */
  readonly callers = new Set<Kept>();
  readonly called = new Set<Kept>();
  /** The storage read by this line and by those below it, whose own records may since be of another value. */
  storage = new Map<StorageCell, number>();
  /** The kinds of things of the world read by this line and by those below it, as in `effects`. */
  groups = 0;
  /** The storage writes up to which `storage` is known to hold. */
  checked = -1;
  outcome: Outcome | undefined;
  valid = false;
  running = false;
  /** While it runs: nothing changed so far, and every read could be followed. */
  quiet = false;
  /** While it runs: something changed, for the verification. A record can also stop being quiet because another one was dropped. */
  changed = false;
  runs = 0;
  /** Reads noted in the last run, and what running it again would cost with the lines below it, in the unit of `Line.balance`. */
  reads = 0;
  work = 0;
  /** What Java counted for the line and those below it (#2238). */
  commands = 0;
  /** Uses since the last run that `Line.balance` does not have yet. A use of a caller is one of the lines it called. */
  uses = 0;
  /** Verification: the outcome it would have had if left out. */
  expected: Outcome | undefined;
  constructor(line: Line, context: ExecutionContext, chain: boolean) { this.line = line; this.context = context; this.chain = chain; }
}
interface Line {
  positional: boolean;
  kept: Map<string | undefined, Kept[]>;
  /** What its records saved less what they cost, in about µs. Below 0 it is looked at when the next tick begins. */
  balance: number;
  suspected: boolean;
  /** The tick in which its records began: the first ones cannot have been used yet. */
  since: number;
  /** The tick from which it is kept again, and how long the next pause is. */
  until: number;
  pause: number;
}
const newLine = (positional: boolean, since: number, {trial, pause}: typeof LIMITS): Line => ({positional, kept: new Map(), balance: trial, suspected: false, since, until: 0, pause});
interface StorageUse { reads: Map<string, Set<string>>; target?: {id: string; keys: string[]; op: string}; stores: Map<string, Set<string>> }
interface Frame { kept: Kept; ir: CommandIR; caller: Frame | undefined; storage: string[] | undefined; hidden: boolean; start: number; below: number; reason: string; /** `Execution.commands` before the line. */ commands: number }
interface Known { type: string; tags: readonly string[]; dimension: string; seen: number }
/** The cells of one entity. */
interface EntityCells { exists?: Cell; allTags?: Cell; tags?: Map<string, Cell>; world: Map<string, WorldCell> }

export type SkipMode = "skip" | "check";
export interface SkipCounts {
  ticks: number;
  /** Lines that ran with a record of their own, and those that ran without one. */
  ran: number; unkept: number;
  /** Lines that ran without a record because records of them did not pay, and how often a line was paused. Not counted while all are. */
  paused: number; pauses: number;
  /** How often all lines were paused, and the ticks that passed so. */
  rests: number; rested: number;
  /** Lines left out; when checking, those that would have been, not counting lines below another one. */
  skipped: number;
  /** When checking: every line compared, also below another one, and those with another outcome or an effect. */
  checked: number; mismatches: number;
  /** Reads noted by lines that ran, and the first of each by a record. */
  reads: number; linked: number;
  /** Changes told to the cells, and the records they dropped. */
  changes: number; dropped: number;
  /** Storage values spelled out after a write, to give them a version. */
  spelled: number;
  /** Things of the world compared, and full or partial comparisons of the entities. */
  compared: number; listings: number; settles: number;
  /** At the end: records, those that would be left out, cells and links between both. */
  kept: number; valid: number; cells: number; links: number;
  /** With `timed`: ms at the start of the ticks, comparing after writes, and telling changes. */
  ms: {start: number; settle: number; tell: number; list: number};
  /** Lines that changed something or read what cannot be followed, by the first reason. */
  reasons: Record<string, number>;
  /** Dropped records by what changed. */
  causes: Record<string, number>;
  /** Things of the world compared, by what is read. */
  kinds: Record<string, number>;
  /** With `timed`: own ms of the lines that ran, without those below them, by the reason they were not kept. */
  spent: Record<string, number>;
}

/** Records of one line and executor: at other places, and with other values in storages. */
const PLACES = 8, VARIANTS = 4;
/** Costs in about µs (#1593, #1718): keeping a line, noting one read, and comparing one thing of the world or its NBT, and listing one entity. */
const RUN = 5, READ = 1, COMPARE = 8, COMPARE_NBT = 60, LIST = 10;
/** The same for what Bedrock is asked for directly (#1878): a block condition, and a position. */
const COMPARE_CHECK = 6, COMPARE_POSITION = 2;
const comparing = ({check, position, kind}: WorldCell): number => check ? COMPARE_CHECK : position ? COMPARE_POSITION : nbtKinds.test(kind) ? COMPARE_NBT : COMPARE;
/** Running a line costs about this many times what keeping it does. */
const SAVES = 4;
/** The most that a line can have saved up for a time when it costs more. */
const SAVED = 4000;
/** How much longer each pause is than the one before, and the longest in ticks. */
const LONGER = 4, LONGEST = 12_800;
const LIMITS = {
  /** What a line may cost before it saved anything. */
  trial: 500,
  /** Ticks before a line is judged, and over which all lines are judged together. */
  tried: 4, round: 20,
  /** What all lines may cost more than they saved before they are paused without waiting for the end of the round. */
  debt: 50_000,
  /** Ticks of the first pause. */
  pause: 200,
};
const nbtKinds = /^(?:field |read(?:Entity(?:Slot|Equipment|ItemNbt)|DisplayNbt|BlockNbt|FallingBlock)$)/;
const ENTITIES = 1, TAGS = 2, PLACE = 4, FIELDS = 8, BLOCKS = 16, OTHER = 32, ALL = 63;
const LISTS = ENTITIES | TAGS;
/** An entity with a body came or went: with it go its riders and drops, and it can change blocks. */
const BODIES = ENTITIES | PLACE | FIELDS | BLOCKS;
/** What each host operation that writes may change besides what `after` tells exactly. Others may change everything. */
const effects: Readonly<Record<string, number>> = {
  random: 0, shuffle: 0, broadcast: 0, worldTime: 0, showClickText: 0, readEntityAttributes: 0,
  summonMarker: 0, summonInteraction: 0, summonDisplay: 0, summonEntity: 0,
  killEntity: 0, writeEntityFields: 0, writeEntityTransform: 0, settleTeleport: 0,
  unlockRecipes: 0, spectate: PLACE, writeExperience: PLACE | FIELDS, writeEntityAttribute: PLACE | FIELDS, writeGlowing: FIELDS,
  editBlockNbt: 0, blockNbtStore: 0, placeContainer: BLOCKS | ENTITIES, placeSign: BLOCKS | ENTITIES, placeLectern: BLOCKS | ENTITIES, writeBlock: BLOCKS | ENTITIES,
};
/** Delegated commands that change nothing a line can read. */
const passing = /^(?:particle|playsound|stopsound|say|tellraw|titleraw|title|me|msg|tell|w)$/;
/** Reads whose answer is compared by reading again, by what may change it. */
const entityReads = new Set(["entityPredicateFlag", "readEntityEffect", "readGlowing", "hasEffects", "readEntityEquipment", "readEntitySlot", "lookedAtEntity", "relatedEntities", "entityMotion", "entityUuid", "readEntityField", "readFallingBlock", "readDisplayNbt", "readEntityItemNbt", "readExperience"]);
const blockReads = new Set(["readFluid", "isBlockLoaded", "readBlock", "readBlockCandidates", "readBlockNbt", "countBlockItems", "matchBlock", "heightmapY", "readLanding"]);
const otherReads = new Set(["anyGlowing", "worldSpawn", "isLoaded", "readBiome", "gameRule", "clockPaused", "difficulty"]);
/** Called by the session itself, or only to report. */
const ignored = new Set(["blockWriteRun", "diagnostic", "unsupportedLine", "functionFailure", "functionStarted", "executionCharged", "hasNativeBlockCondition", "takeRewards"]);
/** Entities without drops, riders or a body: nothing else changes with them. */
const inert = /^minecraft:(?:marker|interaction|\w+_display)$/;
const DISPLAY_FIELDS = new Set(["teleport_duration"]);
/** Fields that `writeEntityFields` can write without changing anything but that entity. On a dropped item, `itemFields` too. */
const ownFields: ReadonlySet<string> = new Set(["data", "name", "display", "interactionFields"]);
const NATIVE_FAILED = "native command failed";

const encode = (value: unknown): unknown => typeof value !== "object" || value === null ? value
  : JSON.stringify(value, (_, part: unknown) => part instanceof Map ? {entries: [...part]} : typeof part === "bigint" ? `${part}L`
    : ArrayBuffer.isView(part) ? Array.from(part as unknown as ArrayLike<number | bigint>, String) : part);
/** Without the NBT, which costs much to read. A line that asks for it is not kept. */
const blockStates = (value: unknown): unknown => Array.isArray(value) ? value.map(({id, states}: {id: string; states: object}) => [id, states])
  : value && !("error" in (value as object)) ? [(value as {id: string}).id, (value as {states: object}).states] : value;
const sameOutcome = (a: Outcome, b: Outcome): boolean => a.success === b.success && !a.returned === !b.returned && !a.explicitReturn === !b.explicitReturn && !a.abandoned === !b.abandoned
  && (a.success ? a.result === (b as {result: number}).result : a.error === (b as {error: string}).error);

type Nodes = NonNullable<CommandIR["command"]>["nodes"];
type PathNode = {kind: string; key?: string};
/** The first key of a path, or "" for one that can reach every key. */
const firstKey = (path: readonly unknown[] | undefined): string => { const first = path?.[0] as PathNode | undefined; return first?.kind === "key" ? first.key! : ""; };

/** Which top-level keys of which storage a line names, and which it writes. */
function storageUse(ir: CommandIR): StorageUse {
  const reads = new Map<string, Set<string>>(), stores = new Map<string, Set<string>>();
  const use: StorageUse = {reads, stores};
  const note = (map: Map<string, Set<string>>, id: string, key: string) => { const keys = map.get(id); if (keys) keys.add(key); else map.set(id, new Set([key])); };
  const walk = (nodes: Nodes) => {
    for (const [i, {value}] of nodes.entries()) {
      if (value?.kind !== "resource" || nodes[i - 1]?.name !== "storage") continue;
      const path = nodes.slice(i + 1).find(node => node.value?.kind === "nbtPath" || node.value?.kind === "resource")?.value;
      note(reads, value.id, path?.kind === "nbtPath" ? firstKey(path.path) : "");
    }
  };
  for (let line: CommandIR | undefined = ir; line; line = line.command?.run) {
    for (const step of line.context) {
      walk(step.nodes);
      const [, kind, id, path] = step.nodes;
      if (step.kind === "store" && kind?.name === "storage" && id?.value?.kind === "resource") note(stores, id.value.id, path?.value?.kind === "nbtPath" ? firstKey(path.value.path) : "");
    }
    const {command} = line;
    if (!command) continue;
    walk(command.nodes);
    const [op, kind, id] = command.nodes;
    if (command.name !== "data" || op?.name === "get" || kind?.name !== "storage" || id?.value?.kind !== "resource") continue;
    const path = command.nodes.find(node => node.name === (op?.name === "modify" ? "targetPath" : "path"))?.value;
    const nbt = command.nodes.find(node => node.name === "nbt")?.value;
    const keys = op?.name === "merge" ? nbt?.kind === "nbt" && nbt.value.type === "compound" ? [...nbt.value.value.keys()] : [""] : [firstKey(path?.kind === "nbtPath" ? path.path : undefined)];
    use.target = {id: id.value.id, keys, op: op?.name === "modify" ? command.nodes[4]?.name ?? "" : op?.name ?? ""};
    for (const key of keys) note(reads, id.value.id, key);
  }
  return use;
}

/** An entity whose attributes are noted when a line looks at them. It has to pass on the optional ones too: a missing one reads as absent (#2028). */
class Followed implements RuntimeEntity, Record<keyof RuntimeEntity, unknown> {
  readonly #entity: RuntimeEntity;
  readonly #skips: LineSkips;
  readonly #hint: EntityHint | undefined;
  constructor(entity: RuntimeEntity, skips: LineSkips, hint?: EntityHint) { this.#entity = entity; this.#skips = skips; this.#hint = hint; }
  // None of these changes while the entity exists: only a player has a name.
  get id() { return this.#entity.id; }
  get type() { return this.#entity.type; }
  get name() { return this.#entity.name; }
  get tags() { this.#skips.readTags(this.id); return this.#entity.tags; }
  hasTag(tag: string): boolean {
    // The selection already depends on who has the tags it asked for.
    if (!this.#hint?.tags.includes(tag) && !this.#hint?.without?.includes(tag)) this.#skips.readTag(this.id, tag);
    return this.#entity.tags.includes(tag);
  }
  get dimension() { this.#skips.readEntity(this.id, "position"); return this.#entity.dimension; }
  get position() { this.#skips.readEntity(this.id, "position"); return this.#entity.position; }
  get rotation() { this.#skips.readEntity(this.id, "rotation"); return this.#entity.rotation; }
  get eyeHeight() { this.#skips.readEntity(this.id, "eyeHeight"); return this.#entity.eyeHeight; }
  get boundingBox() { this.#skips.readEntity(this.id, "boundingBox"); return this.#entity.boundingBox!; }
  get gamemode() { if (this.type === "minecraft:player") this.#skips.readEntity(this.id, "gamemode"); return this.#entity.gamemode; }
  get level() { if (this.type === "minecraft:player") this.#skips.readEntity(this.id, "level"); return this.#entity.level; }
}
type Attribute = "position" | "rotation" | "eyeHeight" | "boundingBox" | "gamemode" | "level";

export interface SkipOptions {
  mode: SkipMode;
  /** Measure the parts, which costs some time itself. */
  timed?: boolean;
  /** Entities as Bedrock has them, in any order. */
  list: (hint?: EntityHint) => readonly RuntimeEntity[];
  /** Whether the runtime killed it and lists it no more. Without this, a listing tells. */
  killed?: (id: string) => boolean;
  report?: (message: string) => void;
  /** Bedrock itself, when the host answers from it. */
  direct?: DirectReads;
  /** For tests: when to stop keeping lines that do not pay. */
  limits?: Partial<typeof LIMITS>;
}

/** Works between `begin` and `end` of a tick. */
export class LineSkips implements LineObserver, SelectionObserver {
  readonly counts: SkipCounts = {ticks: 0, ran: 0, unkept: 0, paused: 0, pauses: 0, rests: 0, rested: 0, skipped: 0, checked: 0, mismatches: 0, reads: 0, linked: 0, changes: 0, dropped: 0, spelled: 0, compared: 0, listings: 0, settles: 0,
    kept: 0, valid: 0, cells: 0, links: 0, ms: {start: 0, settle: 0, tell: 0, list: 0}, reasons: {}, causes: {}, kinds: {}, spent: {}};
  readonly #options: SkipOptions;
  readonly #limits: typeof LIMITS;
  readonly #host: ExecutionHost;
  readonly #lines = new WeakMap<CommandIR, Line>();
  readonly #uses = new WeakMap<CommandIR, StorageUse>();
  readonly #all = new Set<Kept>();
  readonly #byExecutor = new Map<string, Set<Kept>>();
  #frame: Frame | undefined;
  readonly #state: RuntimeState;
  readonly #hooks: {target: Record<string, unknown>; name: string; plain: unknown; following: unknown}[] = [];
  readonly #suspects = new Set<Line>();
  /** What all lines saved less what they cost since the tick `#roundStart`; the tick until which all are paused, and the next pause. */
  #balance = 0;
  #roundStart = 1;
  #restUntil = 0;
  #rest: number;
  /** Stands for the record of a line that has none. */
  readonly #none = new Kept(newLine(false, 0, LIMITS), {position: [0, 0, 0], rotation: [0, 0], anchor: "feet", dimension: ""}, false);
  #ticking = false;
  /** IDs of this tick that now belong to another ID. Lines that still run as one are not kept: their records would follow the old ID. */
  readonly #replaced = new Set<string>();
  /** Depth of running host operations that write. Lines inside one are not followed. */
  #writing = 0;
  /** What may have changed since it was compared, as in `effects`, and the part of it that the runtime itself may have changed. */
  #dirty = 0;
  #soiled = 0;
  readonly #doubtful = new Set<string>();
  #selected: "unchanged" | "retagged" | undefined;
  #reached: readonly string[] | undefined;
  #related: ((id: string, relation: "passengers") => readonly string[] | undefined) | undefined;
  #stamp = 0;
  readonly #known = new Map<string, Known>();
  readonly #entities = new Map<string, EntityCells>();
  /** Those whose riders or vehicle a line has read. */
  readonly #relations = new Set<string>();
  readonly #queries = new Map<string, QueryCell>();
  readonly #blocks = new Map<string, WorldCell>();
  readonly #others = new Map<string, WorldCell>();
  readonly #scores = new Map<string, Map<string, Cell>>();
  readonly #storage = new Map<string, Map<string, StorageCell>>();
  /** Counts the writes to storages. */
  #storageWrites = 0;
  #storageOf: (id: string) => NbtTag | undefined = () => undefined;
  readonly #advancements = new Map<string, Cell>();
  readonly #holders = new Cell();
  /** Who is in which team, as one thing: it seldom changes. */
  readonly #teams = new Cell();
  readonly #predicates = new WeakMap<object, number>();
  #predicateCount = 0;
  #entityById: NonNullable<ExecutionHost["entityById"]>;

  constructor(state: RuntimeState, options: SkipOptions) {
    this.#options = options;
    this.#limits = {...LIMITS, ...options.limits};
    this.#rest = this.#limits.pause;
    this.#host = state.host!;
    this.#entityById = state.host!.entityById!.bind(state.host);
    this.#state = state;
    const targets = [state.scores, state.scores.teams, state.storage, state.advancements, state.host!].map(target => target as unknown as Record<string, unknown>);
    const before = targets.map(target => Object.getOwnPropertyDescriptors(target));
    this.#followScores(state.scores);
    this.#followTeams(state.scores.teams);
    this.#followState(state);
    this.#followHost(state.host as unknown as Record<string, unknown>);
    for (const [i, target] of targets.entries()) for (const [name, {value: following}] of Object.entries(Object.getOwnPropertyDescriptors(target))) {
      const own = before[i]![name];
      // Those of `#opaque` are getters and cost nothing without a running line.
      if (typeof following !== "function" || following === own?.value) continue;
      this.#hooks.push({target, name, plain: own ? own.value : (Object.getPrototypeOf(target) as Record<string, unknown>)[name], following});
    }
  }
  /** While all lines are paused nothing is kept, so that nobody needs the reads or the writes. */
  #detach(): void {
    this.#state.lines = undefined;
    // One that another probe has wrapped since stays, and finds no line to note for.
    for (const {target, name, plain, following} of this.#hooks) if (target[name] === following) target[name] = plain;
    // What changes now is not told: begin with nothing known, as at first.
    for (const kept of [...this.#all]) { kept.line.since = this.#restUntil; this.#forget(kept); }
    for (const known of [this.#known, this.#entities, this.#relations, this.#queries, this.#blocks, this.#others, this.#scores, this.#storage, this.#advancements, this.#byExecutor, this.#doubtful]) known.clear();
  }
  #attach(): void {
    this.#state.lines = this;
    for (const {target, name, plain, following} of this.#hooks) if (target[name] === plain) target[name] = following;
  }

  // The tick

  begin(): void {
    this.#ticking = true;
    this.#replaced.clear();
    this.#frame = undefined;
    this.#writing = 0;
    this.#dirty = ALL;
    this.#soiled = 0;
    this.counts.ticks++;
    if (this.counts.ticks - this.#roundStart >= this.#limits.round || this.counts.ticks - this.#roundStart > this.#limits.tried && this.#balance < -this.#limits.debt) this.#judgeAll();
    if (this.counts.ticks < this.#restUntil) { this.counts.rested++; return; }
    if (!this.#state.lines) this.#attach();
    for (const line of this.#suspects) if (this.counts.ticks - line.since > this.#limits.tried) { this.#suspects.delete(line); this.#judge(line); }
  }
  end(): void { this.#ticking = false; this.#frame = undefined; }
  /** Run work of the session that is not the running line's, such as projecting scores. */
  aside<T>(run: () => T): T {
    const frame = this.#frame;
    this.#frame = undefined;
    try { return run(); } finally { this.#frame = frame; }
  }
  /** Something outside the host operations may have changed the world. */
  worldChanged(): void { if (!this.#writing) this.#soil(ALL); }
  /** The entity with this ID has another one now (#1877), also while a host operation runs. */
  replaced(id: string): void {
    this.#replaced.add(id);
    // What the running lines read of the old ID tells them nothing any more.
    for (let frame = this.#frame; frame; frame = frame.caller) frame.kept.quiet = false;
    this.#soil(ENTITIES);
  }
  #soil(groups: number): void { this.#dirty |= groups; this.#soiled |= groups; }

  // Whether keeping a line pays

  #judgeAll(): void {
    const paid = this.#balance >= 0;
    this.#balance = 0;
    this.#roundStart = this.counts.ticks;
    if (paid) { this.#rest = this.#limits.pause; return; }
    this.counts.rests++;
    this.#roundStart = this.#restUntil = this.counts.ticks + this.#rest;
    this.#rest = Math.min(LONGEST, this.#rest * LONGER);
    this.#detach();
  }
  #charge(line: Line, cost: number): void {
    this.#balance -= cost;
    line.balance -= cost;
    if (line.balance < 0 && !line.suspected) { line.suspected = true; this.#suspects.add(line); }
  }
  /** Add the uses of a record to its line, and pass them on to the lines that it called. */
  #credit(kept: Kept): void {
    const {uses, line} = kept;
    if (!uses) return;
    kept.uses = 0;
    line.balance = Math.min(SAVED, line.balance + SAVES * kept.work * uses);
    if (line.balance === SAVED) line.pause = this.#limits.pause;
    for (const called of kept.called) if (called.valid) called.uses += uses;
  }
  #creditFrom(kept: Kept, seen: Set<Kept>): void {
    if (seen.has(kept)) return;
    seen.add(kept);
    for (const caller of kept.callers) if (caller.valid) this.#creditFrom(caller, seen);
    this.#credit(kept);
  }
  /** Only between ticks, when no line runs: a line cannot lose its record while a caller relies on it. */
  #judge(line: Line): void {
    line.suspected = false;
    const seen = new Set<Kept>(), all = [...line.kept.values()].flat();
    for (const kept of all) this.#creditFrom(kept, seen);
    if (line.balance >= 0) return;
    this.counts.pauses++;
    line.until = this.counts.ticks + line.pause;
    line.pause = Math.min(LONGEST, line.pause * LONGER);
    line.balance = this.#limits.trial;
    for (const kept of all) this.#forget(kept);
  }
  /** Records held now. */
  get kept(): number { return this.#all.size; }
  /** Forget the records of lines that no call will use again (#1987). Only between ticks, as `#judge`. */
  dropLines(lines: readonly CommandIR[]): void {
    for (const ir of lines) {
      const line = this.#lines.get(ir);
      if (line) {
        for (const kept of [...line.kept.values()].flat()) this.#forget(kept);
        this.#suspects.delete(line);
      }
      this.#lines.delete(ir);
      this.#uses.delete(ir);
    }
  }

  // Function lines

  /** The record that takes what is read now. One that will not be kept needs nothing. */
  get #reader(): Kept | undefined { const kept = this.#frame?.kept; return kept?.running && kept.quiet ? kept : undefined; }
  /** The running line, when the storage it asks for is its own. Outside ticks, in chains and inside an operation that writes, nobody tells what becomes of it. */
  get #telling(): Frame | undefined { return this.#following ? this.#frame : undefined; }
  get #following(): boolean { return this.#ticking && this.#writing === 0; }

  enter(ir: CommandIR, context: ExecutionContext, keep: boolean, name: string, number: number, execution: Execution): Outcome | undefined {
    if (!this.#following) return;
    const caller = this.#frame, line = keep ? this.#line(ir) : undefined;
    // Below a line that is verified, every line is followed.
    const replaced = context.executor !== undefined && this.#replaced.has(context.executor);
    if (replaced || line && line.until > this.counts.ticks && !caller?.hidden) {
      if (!replaced) this.counts.paused++;
      if (caller) caller.kept.quiet = false;
      this.#frame = {kept: this.#none, ir, caller, storage: undefined, hidden: caller?.hidden ?? false, start: this.#options.timed ? Date.now() : 0, below: 0, reason: replaced ? "replaced executor" : "paused", commands: 0};
      return;
    }
    if (line?.until) { line.until = 0; line.since = this.counts.ticks; }
    let kept = line && this.#find(line, context);
    // A line of an expanded macro is new every time, and a line that calls itself has one record: the caller's gets the reads.
    if (!kept || kept.running) {
      this.counts.unkept++;
      kept = caller?.kept ?? this.#none;
      this.#frame = {kept, ir, caller, storage: undefined, hidden: caller?.hidden ?? false, start: this.#options.timed ? Date.now() : 0, below: 0, reason: "", commands: 0};
      return;
    }
    let hidden = caller?.hidden ?? false;
    kept.expected = undefined;
    // Near the limit the line has to run, to stop where Java does.
    if (this.#usable(kept) && execution.commands + kept.commands < execution.commandLimit) {
      if (caller) this.#call(caller.kept, kept);
      if (!hidden) { this.counts.skipped++; this.#balance += SAVES * kept.work; }
      kept.uses++;
      if (caller) caller.kept.work += kept.work;
      if (this.#options.mode === "skip") { execution.commands += kept.commands; return kept.outcome; }
      this.counts.checked++;
      kept.expected = kept.outcome;
      hidden = true;
    }
    this.counts.ran++;
    // Links of earlier runs only drop the record more often than needed. Start over now and then.
    // Callers with another value in a storage still rely on them.
    if (++kept.runs % 32 === 0) { this.#drop(kept, "renewed"); this.#unlink(kept); }
    this.#credit(kept);
    kept.storage = new Map();
    kept.groups = 0;
    kept.running = kept.quiet = true;
    kept.changed = false;
    kept.reads = kept.work = 0;
    this.#frame = {kept, ir, caller, storage: undefined, hidden, start: this.#options.timed ? Date.now() : 0, below: 0, reason: "", commands: execution.commands};
    this.#place = `${name}:${number}`;
    return;
  }
  #place = "";
  /** Looks at blocks while none changes. */
  #look: ReturnType<DirectReads["blocks"]> | undefined;

  mark(): Frame | undefined { return this.#frame; }
  /** The execution stopped inside the lines that began after `mark`, so nothing is known of them. */
  unwind(mark: unknown): void {
    for (; this.#frame && this.#frame !== mark; this.#frame = this.#frame.caller) {
      const {kept} = this.#frame;
      if (kept === this.#none) continue;
      kept.quiet = kept.running = false;
      this.#drop(kept, "stopped");
    }
  }
  /** What a line does depends on `max_command_forks`, which no line reads. Call while none runs. */
  forkLimitChanged(): void { for (const kept of this.#all) this.#drop(kept, "fork limit"); }

  leave(outcome: Outcome, execution: Execution): void {
    const frame = this.#frame;
    if (!frame || !this.#following) return;
    const {kept, caller} = frame;
    if (frame.storage) this.#storageWritten(frame, outcome);
    this.#frame = caller;
    // The store itself comes after the line's reads.
    for (const [id, keys] of this.#uses.get(frame.ir)?.stores ?? []) this.#tellStorage(id, keys);
    if (outcome.rewards?.length) this.#changed("rewards", kept);
    if (frame.start) {
      const ms = Date.now() - frame.start, reason = frame.reason || (kept.changed ? "a line below changed something" : "kept");
      if (caller) caller.below += ms;
      this.counts.spent[reason] = (this.counts.spent[reason] ?? 0) + ms - frame.below;
    }
    if (!kept.running || kept === caller?.kept) return;
    kept.running = false;
    kept.commands = execution.commands - frame.commands;
    if (caller) this.#call(caller.kept, kept);
    kept.checked = -1;
    const {expected} = kept, cost = RUN + READ * kept.reads;
    kept.work += cost;
    if (caller) caller.kept.work += kept.work;
    if (!expected) this.#charge(kept.line, cost);
    if (expected && (kept.changed || !sameOutcome(expected, outcome))) this.#mismatch(frame, expected, outcome);
    if (kept.changed && caller) caller.kept.changed = true;
    if (kept.quiet) {
      kept.outcome = outcome;
      kept.valid = true;
    } else {
      if (kept.valid) this.#drop(kept, "ran again");
      if (caller) caller.kept.quiet = false;
    }
  }

  #mismatch({kept, ir}: Frame, expected: Outcome, outcome: Outcome): void {
    this.counts.mismatches++;
    const cells = [...kept.cells].map(cell => cell.constructor.name).join(",");
    this.#options.report?.(`${ir.source} as ${kept.context.executor ?? "server"}: kept ${JSON.stringify(expected)}, ran ${JSON.stringify(outcome)}${!kept.changed ? "" : `, changed something (${this.#lastReason})`}; near ${this.#place}; reads ${cells.slice(0, 200)}`.replace(/\s*\n\s*/g, " "));
  }

  #line(ir: CommandIR): Line {
    let line = this.#lines.get(ir);
    if (!line) this.#lines.set(ir, line = newLine(usesPosition(ir.source) || /\b(?:function|over)\b/.test(ir.source), this.counts.ticks, this.#limits));
    return line;
  }
  #find(line: Line, context: ExecutionContext): Kept {
    const {executor} = context, chain = this.#host.nativeBlockConditions === true;
    let groups = 0;
    for (const kept of line.kept.get(executor) ?? []) if (kept.valid) groups |= kept.groups;
    this.#settle(groups);
    // That can have removed records.
    let list = line.kept.get(executor);
    if (!list) line.kept.set(executor, list = []);
    let same = 0, spare: Kept | undefined;
    for (const kept of list) {
      if (kept.chain !== chain || !this.#sameContext(line, kept.context, context)) continue;
      if (kept.running || this.#usable(kept)) return kept;
      same++;
      if (!spare || !kept.valid || spare.valid && kept.runs < spare.runs) spare = kept;
    }
    if (spare && (!spare.valid || same >= VARIANTS)) return spare;
    if (list.length >= PLACES) this.#forget(list.find(kept => !kept.running) ?? list[0]!);
    list = line.kept.get(executor);
    if (!list) line.kept.set(executor, list = []);
    const kept = new Kept(line, context, chain);
    list.push(kept);
    this.#all.add(kept);
    if (executor !== undefined) {
      const own = this.#byExecutor.get(executor);
      if (own) own.add(kept); else this.#byExecutor.set(executor, new Set([kept]));
    }
    return kept;
  }
  #sameContext({positional}: Line, a: ExecutionContext, b: ExecutionContext): boolean {
    return a === b || a.dimension === b.dimension && a.anchor === b.anchor
      && (!positional || a.position[0] === b.position[0] && a.position[1] === b.position[1] && a.position[2] === b.position[2] && a.rotation[0] === b.rotation[0] && a.rotation[1] === b.rotation[1]);
  }
  /** Whether the line would do now what it did when it was kept. */
  #usable(kept: Kept): boolean {
    if (!kept.valid) return false;
    if (kept.checked === this.#storageWrites) return true;
    for (const [cell, version] of kept.storage) if (cell.version !== version) return false;
    kept.checked = this.#storageWrites;
    return true;
  }
  #call(caller: Kept, called: Kept): void {
    if (caller.running && caller !== called) caller.groups |= called.groups;
    if (caller.running && caller !== called) for (const [cell, version] of called.storage) caller.storage.set(cell, version);
    if (!caller.running || !caller.quiet || caller === called || called.callers.has(caller)) return;
    called.callers.add(caller);
    caller.called.add(called);
  }
  #unlink(kept: Kept): void {
    for (const cell of kept.cells) cell.readers.delete(kept);
    for (const called of kept.called) called.callers.delete(kept);
    kept.cells.clear();
    kept.called.clear();
  }
  /** Remove a record for good, with the lines that relied on it. */
  #forget(kept: Kept): void {
    this.#drop(kept, "forgotten", true);
    this.#unlink(kept);
    for (const caller of kept.callers) caller.called.delete(kept);
    kept.callers.clear();
    this.#all.delete(kept);
    const {executor} = kept.context, list = kept.line.kept.get(executor);
    if (list) { const left = list.filter(other => other !== kept); if (left.length) kept.line.kept.set(executor, left); else kept.line.kept.delete(executor); }
    if (executor !== undefined) this.#byExecutor.get(executor)?.delete(kept);
  }
  #drop(kept: Kept, cause: string, force = false): void {
    if (kept.running) kept.quiet = false;
    if (!kept.valid && !force) return;
    if (kept.valid) { this.counts.dropped++; this.counts.causes[cause] = (this.counts.causes[cause] ?? 0) + 1; }
    kept.valid = false;
    for (const caller of kept.callers) this.#drop(caller, "called line");
    this.#credit(kept);
  }

  // Reads and writes

  #note(cell: Cell, groups = 0): void {
    const kept = this.#reader;
    if (!kept) return;
    kept.groups |= groups;
    kept.reads++;
    this.counts.reads++;
    if (kept.cells.has(cell)) return;
    this.counts.linked++;
    kept.cells.add(cell);
    cell.readers.add(kept);
  }
  #tell(cell: Cell | undefined, cause: string): void {
    if (!cell) return;
    this.counts.changes++;
    if (!cell.readers.size) return;
    const start = this.#options.timed ? Date.now() : 0;
    for (const kept of cell.readers) { this.#drop(kept, cause); this.#release(cell, kept); }
    if (start) this.counts.ms.tell += Date.now() - start;
  }
  /** A record that is not valid needs no link: running the line again makes new ones. */
  #release(cell: Cell, kept: Kept): void { if (!kept.running) { cell.readers.delete(kept); kept.cells.delete(cell); } }
  #lastReason = "";
  /** The running line changed something, or read what cannot be followed. */
  #changed(reason: string, kept = this.#frame?.kept): void {
    if (!kept) return;
    kept.changed = true;
    if (this.#frame?.kept === kept) this.#frame.reason ||= reason;
    if (!kept.quiet) return;
    kept.quiet = false;
    this.#lastReason = reason;
    this.counts.reasons[reason] = (this.counts.reasons[reason] ?? 0) + 1;
  }
  /** A line read `value`. If the others may have seen another one, they are told now: later it could be back to theirs. */
  #noteWorld(cell: WorldCell, groups: number, value: () => unknown, id?: string): void {
    if (!this.#reader) return;
    if (cell.stale) { cell.seen = encode(value()); cell.stale = false; }
    else if (this.#dirty & groups || id !== undefined && this.#doubtful.has(id)) {
      const now = encode(value());
      if (now !== cell.seen) { cell.seen = now; this.#tell(cell, "read again"); }
    }
    this.#note(cell, groups);
  }
  #compare(cell: WorldCell, cause: string): void {
    if (cell.stale) return;
    let used = false;
    for (const kept of cell.readers) {
      if (kept.valid) this.#charge(kept.line, comparing(cell));
      if (used = kept.valid || kept.running) break;
      this.#release(cell, kept);
    }
    if (!used) { cell.stale = true; return; }
    this.counts.compared++;
    this.counts.kinds[cell.kind] = (this.counts.kinds[cell.kind] ?? 0) + 1;
    if (this.#same(cell)) return;
    const now = encode(cell.read());
    if (now === cell.seen) {
      // Only of a position that stayed for a while: one that changes every tick is read by the host anyway.
      const {position} = cell, entity = position?.read();
      if (entity) position!.watch.watch(now, entity.position);
      return;
    }
    cell.seen = now;
    this.#tell(cell, cause);
  }
  /** Whether Bedrock tells without the host that the thing is as it was seen. If not, the host is asked. */
  #same({check, place, position, seen}: WorldCell): boolean {
    if (check) return (this.#look ??= this.#options.direct!.blocks())(check.at, ...place!, check.predicate) === seen;
    return position !== undefined && position.watch.same(seen);
  }

  #cellsOf(id: string): EntityCells {
    let cells = this.#entities.get(id);
    if (!cells) this.#entities.set(id, cells = {world: new Map()});
    return cells;
  }
  readTags(id: string): void { if (!this.#reader) return; this.#settle(LISTS); this.#note(this.#cellsOf(id).allTags ??= new Cell(), LISTS); }
  readTag(id: string, tag: string): void {
    if (!this.#reader) return;
    this.#settle(LISTS);
    const cells = this.#cellsOf(id), tags = cells.tags ??= new Map<string, Cell>();
    let cell = tags.get(tag);
    if (!cell) tags.set(tag, cell = new Cell());
    this.#note(cell, LISTS);
  }
  readEntity(id: string, attribute: Attribute): void {
    if (!this.#reader) return;
    const {world} = this.#cellsOf(id);
    let cell = world.get(attribute);
    if (!cell) {
      const find = this.#entityById;
      world.set(attribute, cell = new WorldCell(attribute, () => { const entity = find(id); return entity && (attribute === "position" ? `${entity.position} ${entity.dimension}` : entity[attribute]); }));
      const {direct} = this.#options;
      if (direct && attribute === "position") cell.position = {watch: direct.position(id), read: () => find(id)};
    }
    this.#noteWorld(cell, PLACE | FIELDS, cell.read, id);
  }

  #followScores(scores: RuntimeState["scores"]): void {
    const {get, set, trackedHolders} = scores;
    const cellOf = (holder: string, objective: string, make: boolean): Cell | undefined => {
      let holders = this.#scores.get(objective);
      if (!holders) { if (!make) return; this.#scores.set(objective, holders = new Map()); }
      let cell = holders.get(holder);
      if (!cell && make) holders.set(holder, cell = new Cell());
      return cell;
    };
    let inside = false;
    scores.get = (holder, objective) => {
      if (this.#reader && !inside) this.#note(cellOf(holder, objective, true)!);
      return get.call(scores, holder, objective);
    };
    scores.set = (holder, objective, value) => {
      const outer = inside;
      inside = true;
      try {
        const before = get.call(scores, holder, objective), ok = set.call(scores, holder, objective, value);
        // The same value again changes nothing, as long as nobody else changes it.
        if (!ok || before === value) { if (this.#reader) this.#note(cellOf(holder, objective, true)!); return ok; }
        this.#changed("score");
        this.#tell(cellOf(holder, objective, false), "score");
        if (before === undefined) this.#tell(this.#holders, "holders");
        return ok;
      } finally { inside = outer; }
    };
    scores.trackedHolders = () => { if (this.#reader) this.#note(this.#holders); return trackedHolders.call(scores); };
    const board = scores as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ["reset", "removeScore", "addObjective", "removeObjective", "setDisplaySlot", "setDisplayName", "setPlayerName", "setTriggerEnabled"]) {
      const original = board[name]!;
      board[name] = (...args) => {
        this.#changed(name);
        const outer = inside;
        inside = true;
        try {
          const result = original.apply(scores, args);
          if (result === false || result === 0) return result;
          const [holder, objective] = args as [string, string | undefined];
          if (name === "removeScore" || name === "reset" && objective !== undefined) this.#tell(cellOf(holder, objective!, false), "score");
          else if (name === "reset") for (const holders of this.#scores.values()) this.#tell(holders.get(holder), "score");
          if (name === "removeScore" || name === "reset") this.#tell(this.#holders, "holders");
          // Rare, and lines read the lists behind these without a method.
          if (name.endsWith("Objective") || name === "setDisplaySlot") this.#dropAll(name);
          return result;
        } finally { inside = outer; }
      };
    }
    this.#opaque(scores, ["triggers"]);
  }
  #followTeams(teams: RuntimeState["scores"]["teams"]): void {
    const board = teams as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ["of", "has", "size"]) {
      const read = board[name]!;
      board[name] = (...args) => { if (this.#reader) this.#note(this.#teams); return read.apply(teams, args); };
    }
    for (const name of ["add", "remove", "empty", "join", "leave"]) {
      const write = board[name]!;
      board[name] = (...args) => {
        const changed = write.apply(teams, args);
        if (changed) { this.#changed("team"); this.#tell(this.#teams, "team"); } else if (this.#reader) this.#note(this.#teams);
        return changed;
      };
    }
  }
  /** Reads through these are not followed: a line that uses one runs every time. */
  #opaque(target: object, names: readonly string[]): void {
    for (const name of names) {
      let owner: object = target, found: PropertyDescriptor | undefined;
      while (!(found = Object.getOwnPropertyDescriptor(owner, name))) owner = Object.getPrototypeOf(owner) as object;
      const {get, value} = found;
      Object.defineProperty(target, name, {configurable: true, get: () => { this.#changed(name); return get ? get.call(target) as unknown
        : (...args: unknown[]) => (value as (...args: unknown[]) => unknown).apply(target, args); }});
    }
  }
  #dropAll(cause: string): void { for (const kept of this.#all) this.#drop(kept, cause); }

  #followState(state: RuntimeState): void {
    const {storage, advancements} = state, {get, writable} = storage;
    this.#storageOf = id => get.call(storage, id) as NbtTag | undefined;
    storage.get = id => {
      const frame = this.#telling;
      // `data remove` and Bedrock implementations change what they got.
      if (!frame) this.#tellStorage(id, [""]);
      else {
        const use = this.#use(frame.ir);
        this.#noteStorage(id, use);
        if (use.target?.id === id && use.target.op === "remove") (frame.storage ??= []).push(id);
      }
      return get.call(storage, id);
    };
    storage.writable = id => {
      const frame = this.#telling;
      if (!frame) this.#tellStorage(id, [""]);
      else {
        const use = this.#use(frame.ir), stored = use.stores.get(id);
        this.#noteStorage(id, use);
        // A store writes at once, and lines may follow before this one ends.
        if (stored) { this.#changed("storage store"); this.#tellStorage(id, stored); }
        if (use.target?.id === id) (frame.storage ??= []).push(id);
        else if (!stored) { this.#changed("storage"); this.#tellStorage(id, [""]); }
      }
      return writable.call(storage, id);
    };
    const {matches, change, restorePlayer} = advancements;
    const cellOf = (player: string) => { let cell = this.#advancements.get(player); if (!cell) this.#advancements.set(player, cell = new Cell()); return cell; };
    advancements.matches = (player, tests) => { if (this.#reader) this.#note(cellOf(player)); return matches.call(advancements, player, tests); };
    advancements.change = (...args) => {
      const result = change.apply(advancements, args);
      if (result.changed) { this.#changed("advancement"); this.#tell(cellOf(args[0]), "advancement"); }
      else if (this.#reader) this.#note(cellOf(args[0]));
      return result;
    };
    advancements.restorePlayer = (...args) => { this.#tell(cellOf(args[0]), "advancement"); restorePlayer.apply(advancements, args); };
    this.#opaque(advancements, ["progress"]);
    this.#opaque(state.bossbars, ["get", "bars", "add", "remove", "update"]);
    this.#opaque(state.schedule, ["schedule", "clear", "tick"]);
  }
  #use(ir: CommandIR): StorageUse {
    let use = this.#uses.get(ir);
    if (!use) this.#uses.set(ir, use = storageUse(ir));
    return use;
  }
  #noteStorage(id: string, use: StorageUse): void {
    const kept = this.#reader;
    if (!kept) return;
    let cells = this.#storage.get(id);
    if (!cells) this.#storage.set(id, cells = new Map());
    for (const key of use.reads.get(id) ?? [""]) {
      let cell = cells.get(key);
      if (!cell) cells.set(key, cell = new StorageCell(() => { const root = this.#storageOf(id); return key === "" || root?.type !== "compound" ? root : root.value.get(key); }, () => { this.counts.spelled++; }));
      kept.reads++;
      kept.storage.set(cell, cell.version);
    }
  }
  /** `""` stands for the whole storage, as a read and as a write. */
  #tellStorage(id: string, keys: Iterable<string>): void {
    const cells = this.#storage.get(id);
    if (!cells) return;
    this.counts.changes++;
    this.#storageWrites++;
    const all = cells.get("");
    if (all) all.written = true;
    for (const key of keys) {
      if (key === "") { for (const cell of cells.values()) cell.written = true; return; }
      const cell = cells.get(key);
      if (cell) cell.written = true;
    }
  }
  /** A `data` command of the line has ended. Those that replace, merge or remove say when they changed nothing. */
  #storageWritten({ir, kept}: Frame, outcome: Outcome): void {
    const {target} = this.#use(ir);
    if (!target) return;
    if (!outcome.success && (target.op === "set" || target.op === "remove" || target.op === "merge") && (outcome.error === "nothing changed" || outcome.error === "source path missing")) return;
    this.#changed("storage", kept);
    this.#tellStorage(target.id, target.keys);
  }

  // The world

  #followHost(host: Record<string, unknown>): void {
    const {entities, entityById, takeRewards} = host as unknown as Required<Pick<ExecutionHost, "entities" | "entityById" | "takeRewards">>;
    this.#related = host.relatedEntities as (id: string, relation: "passengers") => readonly string[] | undefined;
    host.entities = (asked?: EntityHint) => {
      // The line depends on where the entities out of range are too, so it has to look at them.
      const {near, ...rest} = asked ?? {}, hint = near && this.#reader ? rest as EntityHint : asked;
      const found = entities(hint);
      if (!this.#reader) return found;
      this.#settle(LISTS);
      this.#note(this.#query(hint), LISTS);
      return found.map(entity => new Followed(entity, this, hint));
    };
    host.entityById = (id: string) => {
      const found = entityById(id);
      if (!this.#reader) return found;
      this.#settle(LISTS);
      this.#note(this.#cellsOf(id).exists ??= new Cell(), LISTS);
      return found && new Followed(found, this);
    };
    host.takeRewards = () => {
      const rewards = takeRewards();
      if (rewards.length) this.#changed("rewards");
      return rewards;
    };
    for (const [name, value] of Object.entries(host)) {
      if (typeof value !== "function" || ignored.has(name) || name === "entities" || name === "entityById") continue;
      const run = value as (...args: unknown[]) => unknown;
      const reads = entityReads.has(name) ? FIELDS : blockReads.has(name) ? BLOCKS : otherReads.has(name) ? OTHER : 0;
      host[name] = reads ? this.#reading(name, reads, run) : this.#writer(name, run);
    }
  }

  #reading(name: string, group: number, run: (...args: unknown[]) => unknown): (...args: unknown[]) => unknown {
    const states = name === "readBlockCandidates" || name === "readBlock";
    return (...args) => {
      const value = run(...args);
      if (!this.#reader) return value;
      const id = String(args[0]);
      if (name === "readEntityField" && args[1] === "Tags") { this.readTags(id); return value; }
      const cells = group === FIELDS ? this.#cellsOf(id).world : group === BLOCKS ? this.#blocks : this.#others;
      const key = name === "matchBlock" ? `${id} ${String(args[1])} ${this.#predicate(args[2] as object)}`
        : name === "readEntityField" ? `field ${String(args[1])}` : `${name} ${String(encode(args))}`;
      if (name === "relatedEntities") this.#relations.add(id);
      let cell = cells.get(key);
      if (!cell) cells.set(key, cell = new WorldCell(name === "readEntityField" ? `field ${String(args[1])}` : name, () => states ? blockStates(run(...args)) : run(...args), name === "readEntityField" && this.#ownField(id, String(args[1])),
        group === BLOCKS && Array.isArray(args[1]) ? [id, ...args[1] as [number, number, number]] : undefined));
      if (name === "matchBlock" && this.#options.direct) cell.check ??= {predicate: args[2] as BedrockBlockCheck, at: `${id} ${String(args[1])}`};
      this.#noteWorld(cell, group === FIELDS ? PLACE | FIELDS : group, () => states ? blockStates(value) : value, group === FIELDS ? id : undefined);
      if (!states || !value || "error" in (value as object)) return value;
      // The NBT of a state is read when it is asked for, after the comparison above could see it.
      const follow = (block: {nbt?: unknown}) => Object.create(block, {nbt: {get: () => { const {nbt} = block; if (nbt !== undefined) this.#changed("block nbt"); return nbt; }}}) as object;
      return Array.isArray(value) ? value.map(follow) : follow(value);
    };
  }
  /** Kept by the runtime alone: the data of markers, and the fields of displays that Bedrock has no counterpart of. */
  #ownField(id: string, field: string): boolean {
    const type = this.#known.get(id)?.type ?? "";
    return field === "data" && type === "minecraft:marker" || /_display$/.test(type) && DISPLAY_FIELDS.has(field);
  }
  #predicate(predicate: object): number {
    let number = this.#predicates.get(predicate);
    if (number === undefined) this.#predicates.set(predicate, number = ++this.#predicateCount);
    return number;
  }

  #writer(name: string, run: (...args: unknown[]) => unknown): (...args: unknown[]) => unknown {
    return (...args) => {
      this.#selected = this.#reached = undefined;
      this.#writing++;
      let result: unknown, done = false;
      const before = this.#dirty;
      try { result = run(...args); done = true; }
      finally {
        this.#writing--;
        if (!done) { this.#changed(name); this.#soil(ALL); }
        else if (name === "runNative") this.#ranNative(args, result as Outcome | undefined);
        else { this.#changed(name); this.#soil(effects[name] ?? ALL); this.#wrote(name, args, result as {success?: boolean; entity?: string} | undefined); }
        if (this.#dirty & ENTITIES & ~before) { const after = `entities after ${name === "runNative" ? (args[0] as {name: string}).name : name}`; this.counts.kinds[after] = (this.counts.kinds[after] ?? 0) + 1; }
      }
      // A bound store writes later.
      return typeof result !== "function" ? result : (...later: unknown[]) => {
        try { return (result as (...args: unknown[]) => unknown)(...later); } finally { this.#changed(name); this.#soil(BLOCKS | ENTITIES); }
      };
    };
  }
  #ranNative(args: readonly unknown[], result: Outcome | undefined): void {
    const [command, context] = args as [NonNullable<CommandIR["command"]>, ExecutionContext], {name, nodes} = command;
    const selected = this.#selected, reached = this.#reached;
    this.#selected = this.#reached = undefined;
    if (selected === "unchanged") return;
    this.#changed(name);
    if (selected === "retagged" || passing.test(name) || name === "gamerule" && nodes.length < 2) return;
    // Bedrock counted no target.
    const nothing = result?.success === false && result.error === NATIVE_FAILED;
    if (nothing && /^(?:tag|kill|effect|tp|teleport)$/.test(name)) return;
    if (name === "tag") this.#soil(LISTS);
    else if (name === "kill") this.#killed(reached);
    else if (name === "effect") { if (reached) { for (const id of reached) this.#doubtful.add(id); if (nodes.some(({value}) => value?.kind === "resource" && value.id.includes("instant_"))) this.#soil(BODIES); } else this.#soil(ALL); }
    else if (name === "gamerule") this.#soil(OTHER);
    else if (name === "tp" || name === "teleport") {
      const moved = reached ?? (context.executor !== undefined && !nodes.some(node => node.name === "targets") ? [context.executor] : undefined);
      if (moved) for (const id of moved) this.#moved(id); else this.#soil(ENTITIES | PLACE | FIELDS);
    } else if (/^(?:setblock|fill|clone|place)$/.test(name)) this.#soil(BLOCKS | ENTITIES);
    else this.#soil(ALL);
  }
  /** One entity moved, with what rides it. */
  #moved(id: string): void {
    if (this.#doubtful.has(id)) return;
    this.#doubtful.add(id);
    if (this.#entityById(id)?.dimension !== this.#known.get(id)?.dimension) this.#soil(ENTITIES);
    for (const rider of this.#ridersOf(id)) this.#moved(rider);
  }
  /** Entities without a body leave nothing behind, and what rode them is on its own. */
  #killed(ids: readonly string[] | undefined): void {
    if (!ids?.every(id => inert.test(this.#known.get(id)?.type ?? ""))) { this.#soil(BODIES); return; }
    // Bedrock can still give an entity by its ID when no selection finds it any more.
    const left = new Map<string, readonly RuntimeEntity[]>();
    for (const id of ids) {
      const known = this.#known.get(id)!, key = known.tags.join("\n");
      if (!this.#options.killed?.(id) && this.#entityById(id)) {
        if (!known.tags.length) { this.#soil(ENTITIES); continue; }
        let same = left.get(key);
        if (!same) left.set(key, same = this.#options.list({tags: known.tags, playersOnly: false}));
        if (same.some(entity => entity.id === id)) { this.#doubtful.add(id); continue; }
      }
      this.#remove(id, known);
    }
    // Too late to ask who rode them: compare every entity whose riders or vehicle a line has read.
    for (const id of this.#relations) {
      const world = this.#entities.get(id)?.world;
      if (world && [...world.values()].some(cell => cell.kind === "relatedEntities")) this.#doubtful.add(id); else this.#relations.delete(id);
    }
  }
  #ridersOf(id: string): readonly string[] { return this.#related?.(id, "passengers") ?? []; }
  /** Only the block entity at one place changed. A double chest shows it at the next place too. */
  #blockChanged(dimension: unknown, position: unknown): void {
    const [x, y, z] = position as [number, number, number];
    this.#look = undefined;
    for (const cell of this.#blocks.values()) {
      const {place} = cell;
      if (!place) this.#compare(cell, "block");
      else if (place[0] === dimension && Math.abs(place[1] - x) <= 1 && Math.abs(place[2] - y) <= 1 && Math.abs(place[3] - z) <= 1) this.#compare(cell, "block");
    }
  }
  #wrote(name: string, args: readonly unknown[], result: {success?: boolean; entity?: string} | undefined): void {
    const id = String(args[0]);
    if (name.startsWith("summon")) {
      const entity = result?.entity === undefined ? undefined : this.#entityById(result.entity);
      if (entity && inert.test(entity.type) && args[5] === undefined) this.#add(entity);
      else this.#soil(BODIES);
    } else if (name === "writeEntityFields") {
      const fields = Object.entries(args[1] as object).flatMap(([key, value]) => value === undefined ? [] : [key]);
      this.#doubtful.add(id);
      const item = this.#known.get(id)?.type === "minecraft:item";
      if (!fields.every(key => ownFields.has(key) || item && itemFields.has(key))) this.#soil(ALL);
    } else if (name === "writeEntityTransform") this.#moved(id);
    else if (name === "killEntity") this.#killed([id]);
    else if (name === "editBlockNbt") this.#blockChanged(args[0], args[1]);
    else if (name === "settleTeleport") {
      const type = this.#known.get(id)?.type;
      if (type === undefined || /painting|frame/.test(type)) this.#soil(ALL); else this.#doubtful.add(id);
    }
  }
  unchanged(): void { this.#selected = "unchanged"; }
  reaches(ids: readonly string[]): void { this.#reached = ids; }
  retagged(tag: string, add: boolean, ids: readonly string[]): void {
    if (!this.#state.lines) return;
    this.#selected = "retagged";
    for (const id of ids) {
      const known = this.#known.get(id);
      if (!known) { this.#soil(LISTS); continue; }
      if (known.tags.includes(tag) === add) continue;
      known.tags = add ? [...known.tags, tag] : known.tags.filter(other => other !== tag);
      this.#tagChanged(id, known, tag);
    }
  }
  #tagChanged(id: string, known: Known, tag: string): void {
    const cells = this.#entities.get(id);
    this.#tell(cells?.allTags, "tag");
    this.#tell(cells?.tags?.get(tag), "tag");
    for (const query of this.#queries.values()) {
      if (query.readers.size && (query.tags.includes(tag) || query.without.includes(tag)) && query.matches(known, tag)) this.#tell(query, "list");
    }
  }

  #query(hint: EntityHint | undefined): QueryCell {
    const key = hint ? `${hint.playersOnly} ${hint.type} ${hint.tags.join("\n")}\r${hint.without?.join("\n")}` : "";
    let cell = this.#queries.get(key);
    if (!cell) this.#queries.set(key, cell = new QueryCell(hint));
    return cell;
  }
  #add(entity: RuntimeEntity): void {
    const {id} = entity, known: Known = {type: entity.type, tags: [...entity.tags], dimension: entity.dimension, seen: this.#stamp};
    this.#known.set(id, known);
    this.#listChanged(known);
    this.#tell(this.#entities.get(id)?.exists, "entity");
  }
  #listChanged(known: Known): void {
    for (const query of this.#queries.values()) if (query.readers.size && query.matches(known)) this.#tell(query, "list");
  }
  #remove(id: string, known: Known): void {
    this.#known.delete(id);
    this.#listChanged(known);
    const cells = this.#entities.get(id);
    if (cells) {
      this.#entities.delete(id);
      for (const cell of [cells.exists, cells.allTags, ...cells.tags?.values() ?? [], ...cells.world.values()]) if (cell) {
        this.#tell(cell, "entity");
        for (const kept of cell.readers) kept.cells.delete(cell);
      }
    }
    for (const kept of this.#byExecutor.get(id) ?? []) if (!kept.running) this.#forget(kept);
    this.#byExecutor.delete(id);
  }

  /** Compare what may have changed, of these kinds, with what the kept lines saw. */
  #settle(groups: number): void {
    const dirty = this.#dirty & groups, doubtful = (groups & (PLACE | FIELDS)) !== 0 && this.#doubtful.size > 0;
    if (!dirty && !doubtful) return;
    const start = this.#options.timed ? Date.now() : 0, soiled = this.#soiled & dirty, first = !soiled && !doubtful;
    this.#dirty &= ~dirty;
    this.#soiled &= ~dirty;
    this.counts.settles++;
    if (dirty & LISTS) this.#compareEntities((dirty & TAGS) !== 0);
    if (dirty & (PLACE | FIELDS)) for (const cells of this.#entities.values()) this.#compareAll(cells.world, !(soiled & (PLACE | FIELDS)), "entity attribute");
    if (doubtful) {
      for (const id of this.#doubtful) { const cells = this.#entities.get(id); if (cells) this.#compareAll(cells.world, false, "entity attribute"); }
      this.#doubtful.clear();
    }
    if (dirty & BLOCKS) this.#compareAll(this.#blocks, false, "block");
    if (dirty & OTHER) this.#compareAll(this.#others, false, "other");
    if (start) this.counts.ms[first ? "start" : "settle"] += Date.now() - start;
  }
  #compareAll(cells: Map<string, WorldCell>, first: boolean, cause: string): void {
    this.#look = undefined;
    for (const [key, cell] of cells) {
      if (!cell.readers.size) cells.delete(key);
      else if (!first || !cell.own) this.#compare(cell, cause);
    }
  }
  #compareEntities(tags: boolean): void {
    this.counts.listings++;
    const start = this.#options.timed ? Date.now() : 0;
    const stamp = ++this.#stamp, list = this.#options.list();
    this.#balance -= LIST * list.length;
    for (const entity of list) {
      const {id} = entity, known = this.#known.get(id);
      if (!known) { this.#add(entity); continue; }
      known.seen = stamp;
      if (known.dimension !== entity.dimension) { this.#remove(id, known); this.#add(entity); continue; }
      if (!tags) continue;
      const now = entity.tags, before = known.tags;
      if (now.length === before.length && now.every((tag, i) => tag === before[i])) continue;
      known.tags = [...now];
      for (const tag of new Set([...before, ...now])) if (before.includes(tag) !== now.includes(tag)) this.#tagChanged(id, known, tag);
    }
    if (this.#known.size !== list.length) for (const [id, known] of this.#known) if (known.seen !== stamp) this.#remove(id, known);
    if (start) this.counts.ms.list += Date.now() - start;
  }

  /** Mean µs of reading and comparing again what the kept lines read, by kind. For a session at rest. */
  rereads(rounds: number): Record<string, number> {
    const kinds = new Map<string, WorldCell[]>(), result: Record<string, number> = {};
    for (const cells of [...[...this.#entities.values()].map(({world}) => world), this.#blocks, this.#others]) for (const cell of cells.values()) {
      const same = kinds.get(cell.kind);
      if (same) same.push(cell); else kinds.set(cell.kind, [cell]);
    }
    for (const [kind, cells] of kinds) {
      const start = Date.now();
      let differing = 0;
      for (let i = 0; i < rounds; i++, this.#look = undefined) for (const cell of cells) if (!this.#same(cell) && encode(cell.read()) !== cell.seen) differing++;
      result[`read again: ${kind} (${cells.length})`] = (Date.now() - start) * 1000 / (rounds * cells.length) + differing * 0;
    }
    const stored = [...this.#storage.values()].flatMap(cells => [...cells.values()]), start = Date.now();
    for (let i = 0; i < rounds; i++) for (const cell of stored) { cell.written = true; void cell.version; }
    if (stored.length) result[`storage value given its version (${stored.length})`] = (Date.now() - start) * 1000 / (rounds * stored.length);
    return result;
  }

  /** The counts, with those of what is kept now. */
  result(): SkipCounts {
    let valid = 0, links = 0;
    const cells = new Set<Cell>();
    for (const kept of this.#all) { if (kept.valid) valid++; links += kept.cells.size; for (const cell of kept.cells) cells.add(cell); }
    return {...this.counts, kept: this.#all.size, valid, cells: cells.size, links};
  }
}
