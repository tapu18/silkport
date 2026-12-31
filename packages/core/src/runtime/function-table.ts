import type { CommandIR } from "../command/parser.ts";
import { deserializeCommandIR } from "../command/ir-codec.ts";

export type FunctionLines = { ok: true; lines: CommandIR[]; numbers?: readonly number[] } | { ok: false; error: string };

/**
 * Where the 1-based file line of a command leaves the running count: `[command index, file line]` in command order.
 * Commands between two entries are on consecutive lines. A function without blank, comment or joined lines needs none (#905).
 */
export type LineJumps = readonly (readonly [number, number])[];

/** The jumps of a function whose commands start on these file lines, or undefined when they are 1, 2, 3… */
export function lineJumps(numbers: readonly number[]): LineJumps | undefined {
  const jumps = numbers.flatMap((line, index): [number, number][] => line === (numbers[index - 1] ?? 0) + 1 ? [] : [[index, line]]);
  return jumps.length ? jumps : undefined;
}

/** The file line of each of `count` commands. */
export function fileLines(count: number, jumps: LineJumps): number[] {
  const numbers: number[] = [];
  let next = 0;
  for (let index = 0, line = 1; index < count; index++, line++) {
    if (jumps[next]?.[0] === index) line = jumps[next++]![1];
    numbers.push(line);
  }
  return numbers;
}

const invalidLine = (id: string, index: number, diagnostic: string) => `invalid function ${id} line ${index + 1}: ${diagnostic}`;

/**
 * Memory of the script engine per character of serialized IR, in bytes, and what functions may take of it. Measured in BDS
 * (docs/findings/08-性能/1987-function-line-memory.md): Bedrock closes the world at 250 MB, and cycles are only collected
 * after growing to 1.5 times of what is left, so that what stays has to be below about 165 MB. The rest is for the scores,
 * storages and entities of the runtime.
 */
export const FUNCTION_MEMORY = {serialized: 1.17, decoded: 6.5, budget: 120_000_000};
/** The least that may stay decoded, in characters, whatever the serialized lines of the pack take. */
const LEAST_DECODED = 4_000_000;
/** The part of the limit that stays after dropping functions, so that the next drop is not soon. */
const LEFT = 0.75;

/** The tick (`FunctionTable.clock`) of the last call. The object stays the same for an id. */
export interface FunctionUse { used: number }

/**
 * Datapack functions by id. Functions loaded from the runtime pack stay as their serialized lines until
 * a call first needs them (#774): decoding every line at world load stopped BDS by the script watchdog
 * on large packs (#631). `has` and the key order never decode. `trim` takes back the lines of functions that were not called
 * for the longest time (#1987).
 */
export class FunctionTable {
  private readonly stored = new Map<string, CommandIR[] | readonly string[]>();
  private readonly encoded = new Set<string>();
  /** What `setEncoded` stored, also while it is decoded. The runtime pack holds these strings anyway. */
  private readonly sources = new Map<string, {lines: readonly string[]; characters: number; jumps: LineJumps | undefined}>();
  private readonly numbers = new Map<string, readonly number[]>();
  private readonly uses = new Map<string, FunctionUse>();
  /** Characters of all serialized lines, and of those that are decoded now. */
  private characters = 0;
  private decoded = 0;

  /** Changes whenever a function may have other lines than before. Decoding is not a change, and nor is dropping what was decoded. */
  version = 0;
  /** Counts the calls of `trim`. */
  clock = 0;
  /** Characters that may stay decoded. By default it follows from the size of the pack. For tests. */
  limit: number | undefined;

  get size(): number { return this.stored.size; }
  has(id: string): boolean { return this.stored.has(id); }
  keys(): IterableIterator<string> { return this.stored.keys(); }

  /** Store decoded lines. */
  set(id: string, lines: CommandIR[]): this {
    this.version++;
    const source = this.sources.get(id);
    if (source) {
      this.characters -= source.characters;
      if (!this.encoded.has(id)) this.decoded -= source.characters;
      this.sources.delete(id);
    }
    this.stored.set(id, lines);
    this.encoded.delete(id);
    this.numbers.delete(id);
    return this;
  }

  /** Store serialized IR lines, decoded on first use. `jumps` gives their lines in the source file. */
  setEncoded(id: string, lines: readonly string[], jumps?: LineJumps): this {
    this.set(id, []);
    this.stored.set(id, lines);
    const characters = lines.reduce((sum, line) => sum + line.length, 0);
    this.sources.set(id, {lines, characters, jumps});
    this.characters += characters;
    this.encoded.add(id);
    return this;
  }

  /** Where a caller that keeps what it made of the lines, and so does not `read` them, notes that it runs the function. */
  use(id: string): FunctionUse {
    let use = this.uses.get(id);
    if (!use) this.uses.set(id, use = {used: this.clock});
    return use;
  }

  /**
   * Call between ticks, when no function runs. When the decoded lines take too much memory, those that were not used for the
   * longest time become their serialized form again. Gives them with the lines they had, for everyone who keeps something by them.
   */
  trim(): [id: string, lines: readonly CommandIR[]][] {
    this.clock++;
    const limit = this.limit ?? Math.max(LEAST_DECODED, (FUNCTION_MEMORY.budget - FUNCTION_MEMORY.serialized * this.characters) / FUNCTION_MEMORY.decoded);
    if (this.decoded <= limit) return [];
    const dropped: [string, readonly CommandIR[]][] = [];
    const byUse = [...this.sources].filter(([id]) => !this.encoded.has(id)).sort(([a], [b]) => this.use(a).used - this.use(b).used);
    for (const [id, {lines, characters}] of byUse) {
      if (this.decoded <= limit * LEFT) break;
      dropped.push([id, this.stored.get(id) as CommandIR[]]);
      this.stored.set(id, lines);
      this.numbers.delete(id);
      this.encoded.add(id);
      this.decoded -= characters;
    }
    return dropped;
  }

  /** Decode a function's lines if needed. A failure is not cached as lines, so it reports on every call. */
  read(id: string): FunctionLines | undefined {
    const value = this.stored.get(id);
    if (value === undefined) return undefined;
    this.use(id).used = this.clock;
    if (!this.encoded.has(id)) {
      const numbers = this.numbers.get(id);
      return {ok: true, lines: value as CommandIR[], ...(numbers && {numbers})};
    }
    const lines: CommandIR[] = [];
    for (const [index, line] of (value as readonly string[]).entries()) {
      const decoded = deserializeCommandIR(line);
      if (!decoded.ok) return {ok: false, error: invalidLine(id, index, decoded.diagnostic)};
      lines.push(decoded.document.ir);
    }
    const {characters, jumps} = this.sources.get(id)!;
    this.stored.set(id, lines);
    this.encoded.delete(id);
    this.decoded += characters;
    if (jumps) this.numbers.set(id, fileLines(lines.length, jumps));
    return this.read(id);
  }

  /** Decoded lines; throws when a stored function cannot be decoded. */
  get(id: string): CommandIR[] | undefined {
    const read = this.read(id);
    if (read && !read.ok) throw Error(read.error);
    return read?.lines;
  }

  /**
   * Every line of the functions `ids` (all by default) that `mayMatch` does not rule out, in order. It sees the
   * serialized line, so the lines it rejects are never decoded (#936); lines that are already decoded all come back,
   * so callers still check the IR.
   * Throws when a line it lets through cannot be decoded.
   */
  *search(mayMatch: (serialized: string) => boolean, ids: Iterable<string> = this.stored.keys()): IterableIterator<[id: string, line: CommandIR]> {
    for (const id of ids) for (const [index, line] of (this.stored.get(id) ?? []).entries()) {
      if (typeof line !== "string") { yield [id, line]; continue; }
      if (!mayMatch(line)) continue;
      const decoded = deserializeCommandIR(line);
      if (!decoded.ok) throw Error(invalidLine(id, index, decoded.diagnostic));
      yield [id, decoded.document.ir];
    }
  }

  clear(): void {
    this.version++;
    this.stored.clear();
    this.encoded.clear();
    this.sources.clear();
    this.numbers.clear();
    this.uses.clear();
    this.characters = this.decoded = 0;
  }

  *entries(): IterableIterator<[string, CommandIR[]]> {
    for (const id of this.stored.keys()) yield [id, this.get(id)!];
  }

  [Symbol.iterator](): IterableIterator<[string, CommandIR[]]> { return this.entries(); }
}
