// 変換した .mcworld に入る第三者由来のデータを、ファイルと初期化パックの表ごとに数える（#1983）。
//   npm run build:runtime-host && node tools/measure-output-data.ts [結果の JSON] [Java のワールドを残すディレクトリ]
// 自作のワールドを Java 版サーバーで作り、3 通りに変換する。2 つ目の引数のディレクトリがあれば、サーバーを起動せずにそのワールドを使う。
//   plain：中身のないデータパックだけ。used：レシピ・タグ・マクロ・表示エンティティなどを 1 つずつ使う。
//   wide：used に、変換時に対象を絞れない if blocksと、バニラのレシピを遮断する filter を足す。
// commands.json は、もとの文字列の一部が展開後のどのファイル・どのデータベースのブロックにもないことで確かめる。
import AdmZip from "adm-zip";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";
import { paths, repoRoot } from "../packages/bridge/src/paths.ts";
import { loadScenarioDatapack, startScenarioJava } from "../packages/bridge/src/scenario/datapack.ts";
import type { ScenarioDatapack } from "../packages/bridge/src/scenario/types.ts";
import { readArchive, vanillaArchives } from "./bedrock-recipe-ids.ts";
import { acquireServerTestLock } from "../packages/bridge/src/server-test-lock.ts";
import { convertOutput } from "../packages/converter/src/convert-output.ts";
import { MappingLookup, summonableCopies, type MappingTables } from "../packages/core/src/index.ts";

const names = ["plain", "used", "wide"], packPath = "datapacks/je2be-scenario";
const wide = {
  "t:wide": ["execute if blocks 0 -61 0 1 -61 1 4 -61 0 all run scoreboard players set blocks t 1"],
};
const datapack: ScenarioDatapack = {
  functions: {
    "t:used": [
      "scoreboard objectives add mined minecraft.mined:minecraft.stone",
      "execute if block 0 -61 0 #minecraft:logs run scoreboard players set vanilla t 1",
      "execute if block 0 -61 0 #t:ground run scoreboard players set own t 1",
      "execute if entity @e[type=#t:undead] run scoreboard players set undead t 1",
      'function t:macro {z:6,count:1,holder:"macro"}',
      'summon minecraft:item_display 4 -58 4 {item:{id:"minecraft:diamond_sword",count:1}}',
      "summon minecraft:fireball 4 -40 4",
    ],
    "t:macro": ["$setblock 6 -60 $(z) minecraft:oak_stairs[facing=east]", "$give @a minecraft:stick $(count)", "$scoreboard players set $(holder) t 1"],
    ...wide,
  },
  blockTags: { "t:ground": { values: ["#minecraft:dirt", "minecraft:stone"] } },
  entityTypeTags: { "t:undead": { values: ["minecraft:zombie"] } },
  recipes: {
    "t:pillar": { type: "minecraft:crafting_shaped", pattern: ["##", "##", "##"], key: { "#": "minecraft:emerald" }, result: { id: "minecraft:quartz_pillar", count: 1 } },
  },
  advancements: {
    "t:crafted": { criteria: { stick: { trigger: "minecraft:recipe_crafted", conditions: { recipes: "minecraft:stick" } } } },
    "t:burned": { criteria: { fire: { trigger: "minecraft:entity_hurt_player", conditions: { damage: { type: { tags: [{ id: "#minecraft:is_fire", expected: true }] } } } } } },
  },
};

/** Save the world twice in one session: `plain` before the data pack has any content, and `wide` with all of it. */
async function javaWorlds(plain: string, wide: string): Promise<void> {
  const java = await startScenarioJava(datapack);
  const save = async (target: string) => { await java.dump({}); cpSync(java.worldDirectory, target, { recursive: true }); };
  try {
    for (const command of [
      "forceload add 0 0", "scoreboard objectives add t dummy", "scoreboard players set kept t 42",
      'setblock 2 -60 2 minecraft:command_block[facing=south]{Command:"scoreboard players add kept t 1"}',
    ]) await java.exec(command);
    await save(plain);
    await loadScenarioDatapack(java, datapack, []);
    for (const command of [
      'summon minecraft:block_display 8 -58 8 {block_state:{Name:"minecraft:stone"}}', 'summon minecraft:text_display 9 -58 8 {text:"x"}',
      'setblock 4 -60 2 minecraft:command_block[facing=south]{Command:"execute if block 0 -61 0 #minecraft:wool run function t:used"}',
    ]) await java.exec(command);
    await save(wide);
  } finally { await java.stop(); }
}

function files(root: string, dir = root): string[] {
  return readdirSync(dir).sort().flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(root, path) : [relative(root, path)];
  });
}

/** Every data block of a LevelDB table, decompressed. The index block of the table lists them. */
function tableBlocks(file: Buffer): Buffer[] {
  let pos = 0, bytes = file.subarray(-48);
  const varint = () => { let value = 0; for (let scale = 1; ; scale *= 128) { const byte = bytes[pos++]; if (byte === undefined) throw new Error("truncated LevelDB data"); value += (byte & 127) * scale; if (byte < 128) return value; } };
  const read = (offset: number, size: number): Buffer => {
    const stored = file.subarray(offset, offset + size), type = file[offset + size];
    if (type !== 0 && type !== 2 && type !== 4) throw new Error(`unsupported LevelDB compression ${type}`);
    return type === 0 ? stored : type === 2 ? inflateSync(stored) : inflateRawSync(stored);
  };
  varint(); varint();
  const index = read(varint(), varint()), handles: [number, number][] = [];
  bytes = index; pos = 0;
  const end = index.length - 4 - 4 * index.readUInt32LE(index.length - 4);
  while (pos < end) {
    varint();
    const rest = varint(), length = varint(), next = pos + rest + length;
    pos += rest;
    handles.push([varint(), varint()]);
    pos = next; // Chunker pads the handles.
  }
  return [index, ...handles.map(([offset, size]) => read(offset, size))];
}

const WINDOW = 40, ANCHOR = '"type":';
/** The different pieces of WINDOW characters that begin where a node of the command tree names its type. */
function pieces(text: string): Set<string> {
  const found = new Set<string>();
  for (let at = text.indexOf(ANCHOR); at >= 0; at = text.indexOf(ANCHOR, at + 1)) if (at + WINDOW <= text.length) found.add(text.slice(at, at + WINDOW));
  return found;
}

const reportsDir = join(paths.commandsReport, "..");
const tree = JSON.parse(readFileSync(paths.commandsReport, "utf8")) as Record<string, unknown>;
const grammar = pieces(JSON.stringify(tree).replace(/[\s\\]+/g, ""));
const parsers = new Set<string>();
const visit = (node: any): void => { if (node.parser) parsers.add(node.parser); for (const child of Object.values(node.children ?? {})) visit(child); };
visit(tree);
/** Marks that every node of the tree carries. The runtime data and the generated definitions could hold them only as part of a tree. */
const marks = ['"executable":true', '"children":{', '"type":"literal"', '"type":"argument"'];

function grammarTraces(text: string) {
  // Function lines are JSON in strings of the script, so their quotes are escaped once per level.
  const compact = text.replace(/[\s\\]+/g, "");
  return {
    pieces: [...pieces(compact)].filter(piece => grammar.has(piece)).length, marks: marks.reduce((n, mark) => n + compact.split(mark).length - 1, 0),
    parserNames: [...parsers].filter(name => compact.includes(`"${name}"`)).length,
  };
}

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const entries = (value: unknown): number | undefined => Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : undefined;
async function exports(file: string): Promise<Record<string, any>> { return { ...await import(`data:text/javascript;base64,${readFileSync(file).toString("base64")}`) }; }

async function measure(archive: string, work: string) {
  const world = mkdtempSync(join(work, "out-"));
  new AdmZip(archive).extractAllTo(world);
  const outputs = files(world), pack = join(world, "behavior_packs/je2be_init");
  const traces = outputs.flatMap(name => {
    const bytes = readFileSync(join(world, name));
    const parts = /\.(ldb|sst)$/.test(name) ? tableBlocks(bytes) : [bytes];
    const found = parts.map(part => grammarTraces(part.toString("latin1")));
    const total = { pieces: 0, marks: 0, parserNames: Math.max(...found.map(one => one.parserNames)) };
    for (const one of found) { total.pieces += one.pieces; total.marks += one.marks; }
    return total.pieces || total.marks || total.parserNames ? [{ file: name, ...total }] : [];
  });
  const data = await exports(join(pack, "scripts/data.js")), { datapacks } = await exports(join(pack, "scripts/datapacks.js"));
  const recipes = outputs.filter(name => name.startsWith("behavior_packs/je2be_init/recipes/"));
  return {
    archiveBytes: statSync(archive).size,
    unpackedBytes: outputs.reduce((sum, name) => sum + statSync(join(world, name)).size, 0),
    fileCount: outputs.length,
    files: Object.fromEntries([
      ...outputs.filter(name => !recipes.includes(name)).map(name => [name, statSync(join(world, name)).size]),
      ...(recipes.length ? [[`behavior_packs/je2be_init/recipes/*.json (${recipes.length})`, recipes.reduce((sum, name) => sum + statSync(join(world, name)).size, 0)]] : []),
    ]),
    data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, { bytes: size(value), entries: entries(value) }])),
    tables: {
      ...(data.blockStates && { blockStates: { bedrockIds: Object.keys(data.blockStates.rows).length, partial: data.blockStates.partial === true } }),
      ...(data.macroBlocks && { macroBlocks: { rows: data.macroBlocks.blocks.length, javaIds: new Set(data.macroBlocks.blocks.map((row: any) => row.java.id)).size, defaults: Object.keys(data.macroBlocks.defaults) } }),
      registryTags: Object.fromEntries(Object.entries((datapacks.registryTags ?? {}) as Record<string, any>).map(([registry, value]) => [registry, { bytes: size(value), tags: Object.keys(value.tags).length, ...(Object.keys(value.tags).length < 10 && { ids: Object.keys(value.tags) }), ...(value.aliases && { aliases: Object.values(value.aliases as Record<string, string[]>).flat().length }) }])),
      crafts: datapacks.packs.flatMap((one: any) => Object.values(one.advancements ?? {}).flatMap((advancement: any) => Object.values(advancement.triggers ?? {}).flatMap((trigger: any) => trigger.crafts ? [trigger.crafts] : []))),
    },
    grammarTraces: traces,
  };
}

const sorted = (value: any): any => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;

/** How many components of the entity definitions in this repository equal those of the newest BDS definition. */
function entityCopies() {
  const vanilla = new Map<string, Record<string, unknown>>();
  for (const archive of vanillaArchives("entities")) for (const text of readArchive(archive)) {
    let entity;
    try { entity = JSON.parse(text.replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""))["minecraft:entity"]; } catch { continue; }
    if (entity?.description) vanilla.set(entity.description.identifier, entity.components);
  }
  return Object.fromEntries(["armor_stand", ...summonableCopies].map(type => {
    const own = JSON.parse(readFileSync(join(repoRoot, "packages/runtime-host/pack/entities", `${type}.json`), "utf8"))["minecraft:entity"].components;
    const game = vanilla.get(`minecraft:${type}`)!;
    return [type, { own: Object.keys(own).length, vanilla: Object.keys(game).length, equal: Object.keys(own).filter(key => JSON.stringify(sorted(own[key])) === JSON.stringify(sorted(game[key]))).length }];
  }));
}

/** The sizes of the whole sources, to tell a whole table from a part. */
function sources() {
  const tables = JSON.parse(readFileSync(paths.mappings, "utf8")) as MappingTables, lookup = new MappingLookup(tables);
  const jar = new AdmZip(join(paths.javaServer, "server.jar"));
  const inner = new AdmZip(jar.getEntries().find(entry => /^META-INF\/versions\/.+\.jar$/.test(entry.entryName))!.getData()).getEntries().map(entry => entry.entryName);
  const count = (path: string) => inner.filter(name => name.startsWith(`data/minecraft/${path}/`) && name.endsWith(".json")).length;
  const ids = JSON.parse(readFileSync(join(repoRoot, "packages/converter/src/bedrock-recipe-ids.json"), "utf8")) as Record<string, string[]>;
  return {
    reports: Object.fromEntries(["commands.json", "blocks.json", "registries.json"].map(name => [name, statSync(join(reportsDir, name)).size])),
    mappings: { bytes: statSync(paths.mappings).size, blocks: tables.blocks.length, items: tables.items.length, bedrockBlockIds: Object.keys(lookup.blockReadMappings()).length, javaBlockIds: new Set(tables.blocks.map(row => row.java.id)).size },
    serverJar: { recipes: count("recipe"), blockTags: count("tags/block"), entityTypeTags: count("tags/entity_type"), damageTypeTags: count("tags/damage_type"), itemTags: count("tags/item") },
    bedrockRecipeIds: Object.fromEntries(Object.entries(ids).map(([kind, list]) => [kind, list.length])),
    entityCopies: entityCopies(),
    commandsJson: { pieces: grammar.size, parserNames: parsers.size, ownTraces: grammarTraces(JSON.stringify(tree)) },
  };
}

async function convertOne(name: string, work: string): Promise<void> {
  const archive = join(work, "converted", `${name}.mcworld`);
  const { datapacks } = convertOutput(join(work, name), archive);
  writeFileSync(join(work, `${name}.json`), JSON.stringify({ diagnostics: datapacks.diagnostics.reasons, ...await measure(archive, work) }));
}

async function main(target?: string, saved?: string): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), "je2be-output-data-"));
  try {
    const [plain, used, full] = names.map(name => join(work, name)) as [string, string, string];
    if (saved && existsSync(saved)) cpSync(saved, work, { recursive: true });
    else {
      const release = await acquireServerTestLock();
      try { await javaWorlds(plain, full); } finally { release(); }
      if (saved) cpSync(work, saved, { recursive: true });
    }
    console.error(`worlds: ${Math.round(performance.now() / 1000)} s`);
    cpSync(full, used, { recursive: true });
    for (const id of Object.keys(wide)) rmSync(join(used, packPath, "data/t/function", `${id.slice(2)}.mcfunction`));
    const meta = join(full, packPath, "pack.mcmeta");
    writeFileSync(meta, JSON.stringify({ ...JSON.parse(readFileSync(meta, "utf8")), filter: { block: [{ namespace: "minecraft", path: "^recipe/" }] } }));
    mkdirSync(join(work, "converted"));
    // One at a time: Chunker may take 2 GB of heap.
    for (const name of names) {
      await convertOne(name, work);
      console.error(`${name}: ${Math.round(performance.now() / 1000)} s`);
    }
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
    const worlds = Object.fromEntries(names.map(name => [name, JSON.parse(readFileSync(join(work, `${name}.json`), "utf8"))]));
    const result = JSON.stringify({ commit, window: WINDOW, sources: sources(), worlds }, null, 1) + "\n";
    if (target) writeFileSync(target, result); else process.stdout.write(result);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

await main(process.argv[2], process.argv[3]);
