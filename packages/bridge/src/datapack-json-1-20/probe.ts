import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setupJavaGrammar, type JavaGrammarSource } from "@je2be/converter";
import { JavaServer } from "../java.ts";
import { advancements, blockTags, entityTypeTags, functionTags, itemModifiers, itemTags, lootTables, predicates, recipes, reloadFiles, type Files } from "./cases.ts";
import { overlayPacks } from "./packs.ts";

/** Files by directory, `pack.mcmeta` forms, and files to add to the running server one by one. */
export interface Probe { files: Record<string, Files>; overlays: Record<string, object>; reload: Files }
export const probe1_20: Probe = {
  files: {
    predicates, loot_tables: lootTables, item_modifiers: itemModifiers, recipes, advancements,
    "tags/blocks": blockTags, "tags/items": itemTags, "tags/entity_types": entityTypeTags, "tags/functions": functionTags,
  },
  overlays: overlayPacks, reload: reloadFiles,
};
const chest = "3 -60 3", zombie = "@e[tag=probe,limit=1]";

export function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

export function writePacks(root: string, { files: directories, overlays } = probe1_20): string[] {
  const probe = join(root, "probe");
  put(join(probe, "pack.mcmeta"), { pack: { description: "probe", pack_format: 15 } });
  put(join(probe, "data/probe/functions/run.mcfunction"), "scoreboard players add #run probe 1\n");
  for (const [directory, files] of Object.entries(directories)) for (const [id, value] of Object.entries(files)) put(join(probe, "data/probe", directory, `${id}.json`), value);
  return [probe, ...Object.entries(overlays).map(([id, metadata]) => {
    put(join(root, id, "pack.mcmeta"), metadata);
    for (const [directory, value] of [["", 1], ["over/", 2], ["second/", 3]] as const) {
      put(join(root, id, `${directory}data/${id}/functions/which.mcfunction`), `scoreboard players set #which probe ${value}\n`);
    }
    return join(root, id);
  })];
}

/** The files that a load skipped, as `<directory>/<id>`. */
export function skippedFiles(log: readonly string[], namespace: string): Set<string> {
  const directories: Record<string, string> = { recipe: "recipes", "custom advancement": "advancements" };
  const element = new RegExp(`Couldn't parse element (\\w+):${namespace}:([\\w/]+)`);
  const listed = new RegExp(`Parsing error loading (recipe|custom advancement) ${namespace}:([\\w/]+)`);
  // Before 1.20. Predicates are called loot tables too.
  const old = new RegExp(`Couldn't parse (loot table|item modifier) ${namespace}:([\\w/]+)`);
  const file = new RegExp(`Couldn't (?:parse data file|read tag list) \\S+ from ${namespace}:(\\S+)\\.json`);
  return new Set(log.flatMap(line => {
    const [, before, name] = old.exec(line) ?? [];
    if (before) return before === "item modifier" ? `item_modifiers/${name}` : [`loot_tables/${name}`, `predicates/${name}`];
    const [, kind, id] = element.exec(line) ?? listed.exec(line) ?? [];
    return kind ? `${directories[kind] ?? kind}/${id}` : file.exec(line)?.[1] ?? [];
  }));
}

/** `not loaded`, or what the file does. */
export type Outcomes = Record<string, Record<string, string>>;

/** `endless` is a duration of `effect give` that outlasts the test: Java before 1.19.4 has no `infinite`. */
export async function measure(java: JavaServer, { files, overlays: packs, reload } = probe1_20, endless = "infinite") {
  const skipped = skippedFiles(java.log, "probe");
  const run = async (command: string) => (await java.exec(command)).trim();
  const score = async (holder: string) => Number(/has (-?\d+)/.exec(await run(`scoreboard players get ${holder} probe`))?.[1] ?? 0);
  for (const command of [
    "scoreboard objectives add probe dummy", "scoreboard players set #holder probe 7", 'data merge storage probe:data {a:"stored"}',
    "gamerule randomTickSpeed 0", "fill 0 -61 0 15 -61 15 minecraft:farmland[moisture=7]", `setblock ${chest} minecraft:chest`,
    'summon minecraft:zombie 8 -60 8 {NoAI:1b,Silent:1b,PersistenceRequired:1b,Invulnerable:1b,Tags:["probe"],HandItems:[{id:"minecraft:iron_sword",Count:1b,tag:{Damage:5}},{}],ArmorItems:[{},{},{},{id:"minecraft:stone_button",Count:1b}]}',
    `effect give ${zombie} minecraft:speed ${endless} 1`, `scoreboard players set ${zombie} probe 3`,
  ]) await run(command);
  await java.waitGameTicks(3);

  const outcomes: Outcomes = {};
  const record = async (kind: string, read: (id: string) => Promise<string>) => {
    outcomes[kind] = {};
    for (const id of Object.keys(files[kind] ?? {})) outcomes[kind][id] = skipped.has(`${kind}/${id}`) ? "not loaded" : await read(id);
  };
  // A failed condition after `execute as` answers nothing, so the opposite tells it from an error.
  const test = async (condition: string) => {
    if ((await run(`execute as ${zombie} at @s if ${condition}`)).startsWith("Test passed")) return "true";
    return (await run(`execute as ${zombie} at @s unless ${condition}`)).startsWith("Test passed") ? "false" : "error";
  };
  const slot = async () => (await run(`data get block ${chest} Items`)).replace(/^.*?block data: /, "")
    // Drawn at random: only that there is one counts.
    .replace(/instrument: "[^"]+"/, "instrument: <any>").replace(/StoredEnchantments: \[[^\]]+\]/, "StoredEnchantments: <any>");
  await record("predicates", id => test(`predicate probe:${id}`));
  await record("loot_tables", async id => {
    await run(`data modify block ${chest} Items set value []`);
    await run(`execute as ${zombie} at @s run loot replace block ${chest} container.0 1 loot probe:${id}`);
    return slot();
  });
  await record("item_modifiers", async id => {
    await run(`item replace block ${chest} container.0 with minecraft:apple`);
    await run(`item modify block ${chest} container.0 probe:${id}`);
    return slot();
  });
  await record("recipes", async () => "loaded");
  await record("advancements", async () => "loaded");
  await record("tags/blocks", id => test(`block ~ ~-1 ~ #probe:${id}`));
  await record("tags/entity_types", id => test(`entity @s[type=#probe:${id}]`));
  await record("tags/functions", async id => {
    await run("scoreboard players set #run probe 0");
    await run(`function #probe:${id}`);
    return `runs ${await score("#run")}`;
  });

  /** Which copy of the function runs: 1 is the pack's own, 2 and 3 are in overlays, 0 is none. */
  const overlays: Record<string, number> = {};
  for (const id of Object.keys(packs)) {
    await run("scoreboard players set #which probe 0");
    await run(`function ${id}:which`);
    overlays[id] = await score("#which");
  }

  outcomes.reload = {};
  for (const [id, value] of Object.entries(reload)) {
    const file = join(java.worldDirectory, "datapacks/probe/data/probe", `${id}.json`), from = java.log.length;
    put(file, value);
    await run("reload");
    const lines = () => java.log.slice(from), deadline = Date.now() + 30_000;
    while (!lines().some(line => /Loaded \d+ advancements|Failed to execute reload/.test(line))) {
      if (Date.now() > deadline) throw new Error(`reload did not finish: ${id}`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    outcomes.reload[id] = lines().some(line => line.includes("Failed to execute reload")) ? "reload fails"
      : skippedFiles(lines(), "probe").has(id) ? "not loaded" : "loaded";
    rmSync(file);
  }
  return { outcomes, overlays };
}

export async function withServer<T>(source: JavaGrammarSource, packs: (root: string) => string[] | Promise<string[]>, read: (java: JavaServer) => Promise<T> | T): Promise<T> {
  const { java: runtime, serverDirectory, dataVersion } = await setupJavaGrammar(source);
  const root = mkdtempSync(join(tmpdir(), "je2be-datapack-json-"));
  let java: JavaServer | undefined;
  try {
    const datapacks = await packs(root);
    java = await JavaServer.start({
      runtime: { java: runtime, serverDirectory }, datapacks, forceload: [0, 0, 15, 15],
      // 1.18.2 makes a normal world of a name with a namespace.
      ...(dataVersion < 3105 && { levelType: "flat" }),
      initialEnabledPacks: ["vanilla", ...datapacks.map(path => `file/${path.slice(root.length + 1)}`)],
    });
    return await read(java);
  } finally {
    await java?.stop();
    rmSync(root, { recursive: true, force: true });
  }
}
