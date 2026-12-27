import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { javaGrammarSources, setupJavaGrammar, type JavaGrammarSource } from "@je2be/converter";
import { nbtToPlain, parseSnbt } from "@je2be/core";
import { JavaServer, JavaStartError } from "./java.ts";
import { booleans } from "./loose-json/cases.ts";
import { casesFor, values } from "./loose-json/later.ts";

// The cases of versioned-grammar-loose-json.servers.test.ts on the versions from 1.20.4 (#1709).
const golden = new URL("./loose-json/java-later.json", import.meta.url);
const chest = "3 -60 3", zombie = "@e[tag=probe,limit=1]";

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

/** What each file does on that version, or `not loaded`. */
async function measure(source: JavaGrammarSource) {
  const { version } = source, grammar = await setupJavaGrammar(source);
  const { predicates, lootTables } = casesFor(version);
  // Everything runs in one tick, so the farmland stays wet and the zombie does not burn.
  // A function that names a file Java did not load can be missing itself, so each case has its own.
  const functions: Record<string, string[]> = {
    setup: [
      "scoreboard objectives add probe dummy", `setblock ${chest} minecraft:chest`,
      "setblock 8 -61 8 minecraft:farmland[moisture=7]", "setblock 9 -60 8 minecraft:oak_fence_gate[open=false]",
      'summon minecraft:zombie 8.5 -60 8.5 {NoAI:1b,Silent:1b,PersistenceRequired:1b,Invulnerable:1b,Tags:["probe"]}',
      `scoreboard players set ${zombie} probe 3`,
    ],
    ...Object.fromEntries(Object.keys(predicates).map(id => [id, [`execute as ${zombie} at @s store success storage probe:out ${id} byte 1 if predicate probe:${id}`]])),
    ...Object.fromEntries(Object.keys(lootTables).map(id => [id, [
      `data modify block ${chest} Items set value []`,
      `loot replace block ${chest} container.0 1 loot probe:${id}`,
      `data modify storage probe:out ${id} set from block ${chest} Items[0]`,
    ]])),
  };
  const old = source.functionDirectory === "functions", root = mkdtempSync(join(tmpdir(), "je2be-loose-json-")), pack = join(root, "probe");
  let java: JavaServer | undefined;
  try {
    const format = [grammar.packFormat, grammar.packMinor];
    put(join(pack, "pack.mcmeta"), { pack: { description: "probe", ...(grammar.packFormat <= 81 ? { pack_format: grammar.packFormat } : { min_format: format, max_format: format }) } });
    for (const [id, lines] of Object.entries(functions)) put(join(pack, "data/probe", source.functionDirectory, `${id}.mcfunction`), lines.join("\n"));
    put(join(pack, "data/probe/tags", source.functionDirectory, "all.json"), { values: Object.keys(functions).map(id => ({ id: `probe:${id}`, required: false })) });
    for (const [directory, files] of [["predicate", predicates], ["loot_table", lootTables]] as const) {
      for (const [id, value] of Object.entries(files)) put(join(pack, "data/probe", directory + (old ? "s" : ""), `${id}.json`), value);
    }
    const start = () => JavaServer.start({
      runtime: { java: grammar.java, serverDirectory: grammar.serverDirectory }, datapacks: [pack], forceload: [0, 0, 15, 15], initialEnabledPacks: ["vanilla", "file/probe"],
    });
    // Java 26.3 does not start with a file that it cannot read. It names them all, so they are left out the second time.
    const refused = new Set<string>();
    java = await start().catch((error: unknown) => {
      if (error instanceof JavaStartError) for (const line of error.lines) { const id = /Errors in element probe:(\w+):/.exec(line)?.[1]; if (id) refused.add(id); }
      if (!refused.size) throw error;
      rmSync((error as JavaStartError).logFile);
      for (const directory of ["predicate", "loot_table"]) for (const id of refused) rmSync(join(pack, "data/probe", directory, `${id}.json`), { force: true });
      return start();
    });
    await java.exec("function #probe:all");
    const results = nbtToPlain(parseSnbt((await java.exec("data get storage probe:out")).trim().replace(/^.*?contents: /, ""))) as Record<string, unknown>;
    // The ID is `probe:<id>` in the message, or in quotes with the path of the file after it.
    const { log } = java, loaded = (id: string) => !refused.has(id) && !log.some(line => new RegExp(`Couldn't parse .*\\bprobe:${id}\\b`).test(line));
    return {
      predicates: Object.fromEntries(Object.keys(predicates).map(id => [id, loaded(id) ? results[id] === 1 : "not loaded"])),
      lootTables: Object.fromEntries(Object.keys(booleans).flatMap(name => Object.keys(values).map(key => {
        const id = `${name}_${key}`, result = results[id];
        expect(result !== undefined, `${id} is loaded`).toBe(loaded(id));
        // The items of true and false, and which of them the other values give.
        const same = key === "true" || key === "false" ? undefined : ["true", "false"].find(value => JSON.stringify(results[`${name}_${value}`]) === JSON.stringify(result));
        return [id, result === undefined ? "not loaded" : same ?? result];
      }))),
    };
  } finally {
    await java?.stop();
    rmSync(root, { recursive: true, force: true });
  }
}

const sources = javaGrammarSources().filter(({ dataVersion }) => dataVersion >= 3700), versions = sources.map(({ version }) => version);
// Two servers of 1 GB at a time.
for (let i = 0; i < sources.length; i += 2) {
  const pair = sources.slice(i, i + 2);
  it(`reads values of another type on Java ${versions.slice(i, i + 2).join(" and ")} (#1709)`, async () => {
    const observed = Object.fromEntries(await Promise.all(pair.map(async source => [source.version, await measure(source)] as const)));
    const all = existsSync(golden) ? JSON.parse(readFileSync(golden, "utf8")) as Record<string, unknown> : {};
    if (process.env.JE2BE_RECORD === "1") {
      const merged: Record<string, unknown> = { ...all, ...observed };
      writeFileSync(golden, `{\n${versions.filter(version => merged[version]).map(version => `${JSON.stringify(version)}: ${JSON.stringify(merged[version])}`).join(",\n")}\n}\n`);
    } else for (const { version } of pair) expect(observed[version], version).toEqual(all[version]);
  });
}
