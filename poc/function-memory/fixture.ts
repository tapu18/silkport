import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { paths } from "@je2be/bridge";

/** Functions called for the first time in each tick. */
export const PER_TICK = 4;

/** Lines of the same six kinds as poc/datapack-load-cost, but all different, so that equal text cannot make them smaller than real ones. */
export function line(i: number): string {
  switch (i % 6) {
    case 0: return `scoreboard players operation #v${i} bench += #one bench`;
    case 1: return `execute as @a[scores={bench=${i}..}] at @s if block ~ ~-1 ~ minecraft:stone run scoreboard players add @s bench ${i}`;
    case 2: return `data modify storage bench:state value set value {a:${i},b:[1,2,${i}],c:"text ${i}"}`;
    case 3: return `tellraw @a [{"text":"Hello ${i} ","color":"gold"},{"score":{"name":"@s","objective":"bench"}},{"text":" points","bold":true}]`;
    case 4: return `execute if score #gate bench matches ${i} run function bench:f0`;
    default: return `execute if score #gate bench matches ${i} run setblock 20 -59 0 minecraft:gold_block`;
  }
}

/** The tick function calls the next functions f0, f1… by a macro until `functions` were called, then starts over for `rounds`. */
export const driver = (functions: number, rounds: number): Record<string, string[]> => ({
  load: ["scoreboard objectives add bench dummy", "scoreboard players set #one bench 1", "scoreboard players set #next bench 0", "scoreboard players set #round bench 0", "scoreboard players set #loaded bench 1"],
  tick: ["scoreboard players add #ticks bench 1", ...Array.from({length: PER_TICK}, () => `execute if score #round bench matches ..${rounds - 1} run function bench:step`)],
  step: [
    "execute store result storage bench:next n int 1 run scoreboard players get #next bench",
    "function bench:call with storage bench:next",
    "scoreboard players add #next bench 1",
    `execute if score #next bench matches ${functions}.. run function bench:again`,
  ],
  call: ["$function bench:f$(n)"],
  again: ["scoreboard players set #next bench 0", "scoreboard players add #round bench 1"],
});

/** The memory of the script engine, which BDS compares with its limits, in MB of 10^6 bytes. */
export interface MemorySample { tick: number; malloc: number; used: number }

/** Let BDS write its diagnostics, in which the script engine reports its memory, until `restore`. */
export function captureDiagnostics(): {read: () => MemorySample[]; restore: () => void} {
  const properties = join(paths.bedrockServer, "server.properties"), folder = join(paths.bedrockServer, "diagnostics");
  const before = readFileSync(properties, "utf8"), files = () => existsSync(folder) ? readdirSync(folder).sort() : [];
  const old = new Set(files());
  appendFileSync(properties, "\ndiagnostics-capture-auto-start=true\ndiagnostics-capture-max-files=20\ndiagnostics-capture-max-file-size=200000000\n");
  const made = () => files().filter(file => !old.has(file)).map(file => join(folder, file));
  return {
    read: () => made().flatMap(file => readFileSync(file, "utf8").split("\n")).flatMap(text => {
      if (!text.startsWith("H4s")) return [];
      let entry: {tick: number; stats?: {name: string; children: {name: string; values?: number[]}[]}[]};
      // The last line can be cut off when BDS closed.
      try { entry = JSON.parse(gunzipSync(Buffer.from(text, "base64")).toString("utf8")); } catch { return []; }
      return (entry.stats ?? []).filter(({name}) => name === "scripting_engine").map(({children}) => {
        const mb = (name: string) => Math.round(children.find(child => child.name === name)?.values?.[0] ?? NaN) / 1000;
        return {tick: entry.tick, malloc: mb("Malloc Size (KB)"), used: mb("Memory Used (KB)")};
      });
    }),
    restore: () => { writeFileSync(properties, before); for (const file of made()) rmSync(file); },
  };
}
