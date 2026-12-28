import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { commandCases, resetCommands, still } from "./before-1-20/commands.ts";
import { damageTables, probe1_19 } from "./before-1-20/datapack.ts";
import { savedFields, writeSummons } from "./before-1-20/nbt.ts";
import { oldSources } from "./before-1-20/sources.ts";
import { readSavedWorld } from "./before-1-20/world.ts";
import { measure, probe1_20, withServer, writePacks, type Outcomes, type Probe } from "./datapack-json-1-20/probe.ts";
import type { JavaServer } from "./java.ts";

/**
 * What the grammar does not show of Java 1.18.2 to 1.19.4 (#1671): how they read the JSON of data packs, which NBT they save, and whether the
 * converter's readers understand their worlds. 1.20 and 1.20.4 are measured the same way to compare with.
 * One server start per version covers everything.
 */
const sources = [...oldSources, ...javaGrammarSources().filter(({ version }) => version === "1.20" || version === "1.20.4")];

/** The files of #1669 and the new ones in one pack. */
const probe: Probe = {
  ...probe1_20, overlays: { ...probe1_20.overlays, ...probe1_19.overlays },
  files: Object.fromEntries(Object.entries(probe1_20.files).map(([directory, files]) => [directory, { ...files, ...probe1_19.files[directory] }])),
};

/** Load the chunk of `still`. Its blocks may be there before its entities, and `if loaded` never passes for a chunk that does not tick. */
async function enterStill(java: JavaServer): Promise<void> {
  await java.exec(`forceload add ${still.forced.join(" ")}`);
  await java.exec(`summon minecraft:marker ${still.block.join(" ")} {Tags:["still"]}`);
  const deadline = Date.now() + 60_000;
  while (!(await java.exec("execute if entity @e[tag=still]")).startsWith("Test passed")) {
    if (Date.now() > deadline) throw new Error(`entities at ${still.block.join(" ")} did not load`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await java.exec("kill @e[tag=still]");
}

async function runCommands(java: JavaServer): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {};
  await enterStill(java);
  for (const [id, commands] of Object.entries(commandCases)) {
    result[id] = [];
    for (const command of commands) {
      if (command === "WAIT") { await java.waitGameTicks(3); continue; }
      // `summon` answers with the name only, and a UUID is random.
      result[id].push((await java.exec(command)).trim().replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "<uuid>").replace(/Killed \d+ entities/, "Killed entities"));
    }
    for (const command of resetCommands) await java.exec(command);
  }
  // The saved world lists the forced chunks.
  await java.exec(`forceload remove ${still.forced.join(" ")}`);
  return result;
}

/** What a pig drops with each table of damageTables when `loot … kill` asks, whose damage is magic. */
async function damageDrops(java: JavaServer, loaded: Record<string, string>): Promise<Record<string, string>> {
  const result: Record<string, string> = {}, chest = "3 -60 3";
  for (const id of Object.keys(damageTables)) {
    if (loaded[`damage/${id}`] === "not loaded") { result[id] = "not loaded"; continue; }
    await java.exec(`data modify block ${chest} Items set value []`);
    await java.exec(`summon minecraft:pig 8 20 8 {Tags:["t"],NoGravity:1b,NoAI:1b,DeathLootTable:"probe:damage/${id}"}`);
    await java.exec(`loot replace block ${chest} container.0 1 kill @e[tag=t,limit=1]`);
    result[id] = /minecraft:stone/.test(await java.exec(`data get block ${chest} Items`)) ? "met" : "not met";
    for (const command of resetCommands) await java.exec(command);
  }
  expect(result).toMatchObject({ control: "met" });
  return result;
}

const file = (name: string) => new URL(`./before-1-20/${name}.json`, import.meta.url);
const golden = (name: string) => existsSync(file(name)) ? JSON.parse(readFileSync(file(name), "utf8")) as Record<string, unknown> : {};
function check(name: string, version: string, observed: unknown): void {
  const all = golden(name);
  if (process.env.JE2BE_RECORD === "1") {
    all[version] = observed;
    writeFileSync(file(name), JSON.stringify(all, null, 1) + "\n");
  }
  expect.soft(observed, `${name} ${version}`).toEqual(all[version]);
}

/** Entries of `observed` that `base` lacks or has otherwise. */
const differences = <T>(observed: Record<string, T>, base: Record<string, T>) =>
  Object.fromEntries(Object.entries(observed).filter(([id, value]) => JSON.stringify(value) !== JSON.stringify(base[id])));

const recorded1_20 = (JSON.parse(readFileSync(new URL("./datapack-json-1-20/java.json", import.meta.url), "utf8")) as Record<string, { outcomes: Outcomes; overlays: Record<string, number> }>)["1.20"]!;

describe("Java 1.18.2 to 1.19.4 apart from the grammar (#1671)", () => {
  for (const source of sources) it(`measures Java ${source.version}`, async () => {
    const reports = join((await setupJavaGrammar(source)).commandsPath, "..");
    await withServer(source, root => [...writePacks(root, probe), writeSummons(root, reports)], async java => {
      const { outcomes, overlays } = await measure(java, probe, oldSources.includes(source as never) && source.version !== "1.19.4" ? "1000000" : "infinite");
      const added: Record<string, object> = Object.fromEntries(Object.entries(probe1_19.files).map(([kind, files]) => [kind, Object.fromEntries(Object.keys(files).map(id => [id, outcomes[kind]![id]]))]));
      const changed = Object.fromEntries(Object.entries(recorded1_20.outcomes).map(([kind, base]) =>
        [kind, differences(Object.fromEntries(Object.keys(base).map(id => [id, outcomes[kind]![id]!])), base)]));
      added.loot_tables = Object.fromEntries(Object.entries(added.loot_tables!).filter(([id]) => !id.startsWith("damage/")));
      added.damage = await damageDrops(java, outcomes.loot_tables!);
      added.overlays = Object.fromEntries(Object.keys(probe1_19.overlays).map(id => [id, overlays[id]]));
      const known = Object.fromEntries(Object.keys(recorded1_20.overlays).map(id => [id, overlays[id]!]));
      check("datapack", source.version, { changed: { ...changed, overlays: differences(known, recorded1_20.overlays) }, added });
      check("nbt", source.version, await savedFields(java, reports));
      check("commands", source.version, await runCommands(java));
      check("world", source.version, await readSavedWorld(java));
    });
  });
});
