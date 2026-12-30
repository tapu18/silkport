import type { CommandResult } from "@je2be/core/host";
import { system } from "@minecraft/server";
import { NATIVE_FAILED } from "./diagnostics.ts";
import { dimensionOf } from "./dimension.ts";
import { attempt } from "./host-result.ts";

// The ticking areas of `forceload` (#684). Bedrock keeps the name of a removed area until the tick is over: an area added
// again under it is refused, and a second removal still counts. So an area that comes back in the same tick, as with
// `forceload remove all` and `forceload add ~ ~` in a tick function, takes another name, which also keeps its chunks loaded.

const NAMES = 3;
const names = (base: string): string[] => Array.from({length: NAMES}, (_, index) => index ? `${base}_${index + 1}` : base);

/** The name each area has, by dimension and base name. Not saved: after a restart every name is tried. */
const active = new Map<string, string>();
/** What was removed in `tick`: names with their dimension, and dimensions of a `remove_all`. */
let tick = -1;
const removed = new Set<string>();
const cleared = new Set<string>();

const failed: CommandResult = {success: false, error: NATIVE_FAILED};

/** Run a `tickingarea` command that a `forceload` was rewritten to. */
export function runTickingArea(dimension: string, command: string): CommandResult {
  if (tick !== system.currentTick) {
    tick = system.currentTick;
    removed.clear();
    cleared.clear();
  }
  let error: string | undefined;
  const run = (line: string): boolean => {
    const result = attempt(() => dimensionOf(dimension).runCommand(line).successCount);
    if (!result.ok) error ??= result.error.message;
    return result.ok && result.value > 0;
  };
  const outcome = (success: boolean): CommandResult => success ? {success: true, result: 1} : error === undefined ? failed : {success: false, error};
  const prefix = `${dimension} `;
  if (command === "tickingarea remove_all") {
    run(command);
    for (const [key, name] of active) if (key.startsWith(prefix)) { removed.add(prefix + name); active.delete(key); }
    cleared.add(dimension);
    // Java succeeds with 0, also without forced chunks.
    return error === undefined ? {success: true, result: 0} : outcome(false);
  }
  const space = command.lastIndexOf(" ") + 1, start = command.slice(0, space), base = command.slice(space), key = prefix + base;
  const known = active.get(key), free = (known === undefined ? names(base) : [known]).filter(name => !removed.has(prefix + name));
  if (start === "tickingarea remove ") {
    // An area of a cleared dimension is gone, unless it was added since.
    if (known === undefined && cleared.has(dimension)) return failed;
    let found = false;
    for (const name of free) if (run(start + name)) { found = true; removed.add(prefix + name); }
    active.delete(key);
    return outcome(found);
  }
  // Which names a cleared dimension had is not known after a restart, so a refused one may only be a removed one.
  for (const name of known === undefined && cleared.has(dimension) ? free : free.slice(0, 1)) if (run(start + name)) {
    active.set(key, name);
    return outcome(true);
  }
  return outcome(false);
}
