import { irTextFormat, setIrTextFormat } from "../command/ir-codec.ts";
import { expandMacro } from "../command/macro-arguments.ts";
import type { CommandIR } from "../command/parser.ts";
import type { NbtCompound, NbtTag } from "../nbt/nbt.ts";
import type { FunctionTable } from "./function-table.ts";

/** The lines of a function that has macro lines, with one set of arguments filled in. */
export interface Expansion {
  readonly id: string;
  /** The lines as they are stored, with their holes. A line without holes is the same object in `lines`. */
  readonly stored: readonly CommandIR[];
  readonly lines: readonly CommandIR[];
  readonly numbers: readonly number[] | undefined;
  /** Later calls with the same values get the same object. */
  readonly kept: boolean;
}

/**
 * Lines that a generation may hold. The kept ones are at most twice as many, whatever the arguments are
 * (docs/findings/08-性能/1856-macro-expansions.md).
 */
export const GENERATION_LINES = 2048;
/** Arguments with longer text are not kept: spelling and comparing them costs as much as what it saves. */
const LONGEST_KEY = 256;
/** How many more new values than known ones a function may have before it is doubted. */
export const DOUBT = 32;

/** The parameters that the lines of a function use, or null for a function without macro lines. */
const parameters = new WeakMap<readonly CommandIR[], readonly string[] | null>();
function parametersOf(lines: readonly CommandIR[]): readonly string[] | null {
  let found = parameters.get(lines);
  if (found === undefined) {
    const macros = lines.flatMap(({macro}) => macro ?? []);
    found = macros.length ? [...new Set(macros.flatMap(macro => macro.arguments.flatMap(({parts}) => parts.flatMap(part => typeof part === "string" ? [] : part.key))))] : null;
    parameters.set(lines, found);
  }
  return found;
}

/** Text that differs whenever the text filled into a hole does. Undefined for compounds, lists and arrays, whose text is long. */
function keyOf(tag: NbtTag | undefined): string | undefined {
  switch (tag?.type) {
    // The length keeps a value from running into the next one.
    case "string": return `${tag.value.length}:${tag.value}`;
    case "byte": case "short": case "int": case "long": return `${tag.value},`;
    // Java writes -0.0 with its sign, and a float with the digits of a float.
    case "float": case "double": return `${tag.type === "float" ? "f" : "d"}${Object.is(tag.value, -0) ? "-0" : tag.value},`;
  }
  return;
}
function argumentsKey(names: readonly string[], args: NbtCompound | undefined): string | undefined {
  let key = "";
  for (const name of names) {
    const part = keyOf(args?.value.get(name));
    if (part === undefined) return;
    key += part;
  }
  return key.length > LONGEST_KEY ? undefined : key;
}

/**
 * Expanded functions by the values of their arguments (#1856). An expansion follows from the stored lines and the text of the
 * arguments alone, and IR is not changed after it is built, so the same lines serve every call with the same values.
 *
 * They are kept in two generations. A call moves its expansion to the young one; when that is full, the old one is dropped
 * and the young one takes its place. So arguments that never come back push out only what is not used in the meantime.
 *
 * Keeping an expansion that is not used again saves nothing and takes memory. When most calls of a function bring new values,
 * only the values are noted, and an expansion is kept from the second time that its values are seen.
 */
export class MacroExpansions {
  /** Compares a kept expansion with a new one (#1517). Absent in converted worlds. */
  verify: ((id: string, kept: readonly CommandIR[], again: () => unknown) => void) | undefined;
  /** Why Java does not read a macro line with its values although its form is right (`load-references.ts`). */
  refuses: ((line: CommandIR, id: string) => string | undefined) | undefined;
  /** For tests and measurements. 0 keeps nothing. */
  limit = GENERATION_LINES;
  doubt = DOUBT;
  /** Calls that found their expansion, and those that made one. */
  readonly counts = {reused: 0, made: 0};
  private readonly functions: FunctionTable;
  private version = -1;
  /** By function and values. Null for values that were only noted, which count as one line. */
  private young = new Map<string, Expansion | null>();
  private old = new Map<string, Expansion | null>();
  private youngLines = 0;
  private oldLines = 0;
  /** New values less known ones of each function, from 0 to `doubt`. */
  private readonly news = new Map<string, number>();

  constructor(functions: FunctionTable) { this.functions = functions; }

  /** Lines held now. */
  get lines(): number { return this.youngLines + this.oldLines; }

  /** The function with its arguments, null when it has no macro lines, or why Java would not run any of it. */
  expand(id: string, stored: readonly CommandIR[], numbers: readonly number[] | undefined, args: NbtCompound | undefined): Expansion | null | {error: string} {
    const names = parametersOf(stored);
    if (!names) return null;
    if (this.version !== this.functions.version) this.clear();
    const values = argumentsKey(names, args), key = values === undefined || stored.length > this.limit ? undefined : `${id} ${values}`;
    let known: Expansion | null | undefined;
    if (key !== undefined) {
      known = this.young.get(key);
      if (known === undefined && (known = this.old.get(key)) !== undefined) {
        this.old.delete(key);
        this.oldLines -= known?.lines.length ?? 1;
        if (known) this.keep(key, known);
      }
    }
    // The function was dropped and decoded again (#1987): what others keep by its lines is by the new ones.
    if (known && known.stored !== stored) known = undefined;
    if (known) {
      const news = this.news.get(id);
      if (news) this.news.set(id, news - 1);
      this.counts.reused++;
      this.verify?.(id, known.lines, () => this.instantiate(id, stored, numbers, args));
      return known;
    }
    const lines = this.instantiate(id, stored, numbers, args);
    if ("error" in lines) return lines;
    this.counts.made++;
    let kept = key !== undefined;
    if (known === undefined && kept) {
      const news = this.news.get(id) ?? 0;
      if (news < this.doubt) this.news.set(id, news + 1); else kept = false;
    }
    const made: Expansion = {id, stored, lines, numbers, kept};
    if (key !== undefined) this.keep(key, kept ? made : null);
    return made;
  }

  private keep(key: string, value: Expansion | null): void {
    // The values were noted before, or have an expansion of lines that were dropped since.
    const before = this.young.get(key);
    if (before !== undefined) this.youngLines -= before?.lines.length ?? 1;
    const length = value?.lines.length ?? 1;
    if (this.youngLines + length > this.limit) {
      this.young.delete(key);
      this.old = this.young;
      this.oldLines = this.youngLines;
      this.young = new Map();
      this.youngLines = 0;
    }
    this.young.set(key, value);
    this.youngLines += length;
  }
  private clear(): void {
    this.version = this.functions.version;
    this.young = new Map();
    this.old = new Map();
    this.youngLines = this.oldLines = 0;
    this.news.clear();
  }

  /** Java instantiates all macro lines before the function can have side effects. */
  private instantiate(id: string, stored: readonly CommandIR[], numbers: readonly number[] | undefined, args: NbtCompound | undefined): CommandIR[] | {error: string} {
    const lines: CommandIR[] = [];
    for (const [index, line] of stored.entries()) {
      const result = expandMacro(line, args);
      if (!result.ok) return {error: `${result.reason} (line ${numbers?.[index] ?? index + 1})`};
      if (result.ir !== line) {
        const reason = this.refuses?.(result.ir, id);
        if (reason) return {error: `${reason} (line ${numbers?.[index] ?? index + 1})`};
        setIrTextFormat(result.ir, irTextFormat(line));
      }
      lines.push(result.ir);
    }
    return lines;
  }
}
