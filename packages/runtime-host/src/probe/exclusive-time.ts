import type { TickLines } from "../../../bridge/src/probe-contract.ts";
import { session, type RuntimeSession } from "../main.js";

// Exclusive timing by function line and part (#1242): the time since the last mark goes to the part running until now, so
// the parts add up to runTick. Parts: "core" (interpretation), "host:<operation>", "project" (scores written to BE before a
// native command) and "session" (outside the lines: score sync, the copy of the scores and the last projection). A plain
// line without `execute` counts for its caller.

export interface ExclusiveTimeOptions {
  /** Where the time of a line is added up. Defaults to "<function>:<line>". */
  line?: (origin: {function: string; line: number}) => string;
  /** The part of a host operation other than `runNative`. */
  operation?: (name: string, args: unknown[]) => string;
  /**
   * Divide "core" by the host operation that ended last in the line: "core after host:entities[tags]" is mostly the
   * selection among what it gave (#1833). Plain "core" then counts how often the line began or went on after a call.
   */
  divideCore?: boolean;
}

export interface ExclusiveTime {
  /** Start of runTick, with its Date.now(). */
  start(now: number): void;
  end(): void;
  /** The last `ms` of the running part went to `name`, which belongs to no line. */
  move(name: string, ms: number): void;
  /** What was measured since the last call. */
  take(): TickLines;
}

export function exclusiveTime({line: lineOf = origin => `${origin.function}:${origin.line}`, operation = name => name, divideCore = false}: ExclusiveTimeOptions = {}): ExclusiveTime {
  let times: TickLines = {};
  const parts: string[] = [], wrapped = new WeakSet<object>();
  let inTick = false, part = "session", mark = 0, line = "-", watched: RuntimeSession | undefined;
  const entryOf = (name: string): [number, number] => times[`${line} ${name}`] ??= [0, 0];
  function markLine(): void {
    const now = Date.now();
    if (now !== mark) entryOf(part)[0] += now - mark;
    mark = now;
  }
  function inPart<R>(name: string, run: () => R): R {
    if (!inTick) return run();
    markLine();
    parts.push(part);
    part = name;
    entryOf(name)[1]++;
    try { return run(); }
    finally {
      markLine();
      part = parts.pop()!;
      if (divideCore && part.startsWith("core") && name !== "project") part = `core after ${name}`;
    }
  }
  function watch(): void {
    if (watched === session || !session) return;
    watched = session;
    const {state} = session, host = state.host as unknown as Record<string, unknown>;
    for (const [name, operate] of Object.entries(host)) {
      if (typeof operate !== "function" || name === "executionCharged") continue;
      const run = operate as (...args: unknown[]) => unknown;
      host[name] = (...args: unknown[]) => inPart(name === "runNative" ? `host:runNative:${(args[0] as {name: string}).name}` : `host:${operation(name, args)}`, () => run.apply(host, args));
    }
    let executing = state.executing;
    Object.defineProperty(state, "executing", {configurable: true, get: () => executing, set(next: typeof executing) {
      if (inTick) markLine();
      // The same line again: a command of it, which goes on where it was.
      const moved = next !== executing;
      executing = next;
      line = next ? lineOf(next) : "-";
      if (divideCore && inTick && moved && part.startsWith("core")) entryOf(part = "core")[1]++;
    }});
    // executeWritable assigns the object that it then reads beforeNative from.
    type Writing = {beforeNative: (...args: unknown[]) => unknown} | undefined;
    let writing: Writing;
    Object.defineProperty(session, "writing", {configurable: true, get: () => writing, set(next: Writing) {
      if (next && next !== writing && !wrapped.has(next)) {
        const {beforeNative} = next;
        wrapped.add(next);
        next.beforeNative = (...args) => inPart("project", () => beforeNative(...args));
      }
      // Leaving executeWritable: the last projection follows.
      if (inTick) { markLine(); part = next ? "core" : "session"; }
      writing = next;
    }});
  }
  return {
    start(now) { watch(); part = "session"; line = "-"; mark = now; inTick = true; },
    end() { markLine(); inTick = false; },
    move(name, ms) {
      if (!inTick || !ms) return;
      markLine();
      entryOf(part)[0] -= ms;
      const entry = times[`- ${name}`] ??= [0, 0];
      entry[0] += ms; entry[1]++;
    },
    take() { const taken = times; times = {}; return taken; },
  };
}
