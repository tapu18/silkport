import { readFileSync } from "node:fs";
import AdmZip from "adm-zip";
import { blockAt, blockEntities, child, commandBlocksInChunk, deserializeStorage, MappingLookup, nbtToPlain, parseSnbt, readNbt, RegionFile, type MappingTables, type NbtCompound, type NbtTag } from "@je2be/core";
import {
  analyzeWorldConversion, collectInitialBossbars, collectInitialGameRules, collectInitialSchedules, collectInitialStorage, collectInitialWorldSettings, collectPlacedEntities, containerLocksInChunk, decompress, emptyPlacedItemReport, JavaWorld, loadBlockDefaults,
  loadBlocksInChunk, placedItemsInChunk, readJavaValidationContext, savedBlocksInChunk, savedTicksInChunk, type RewriteResources, type SavedBlocks,
} from "@je2be/converter";
import { paths } from "../paths.ts";
import { recordDirectory } from "./record.ts";

export const recordedZip = (version: string): string => `${recordDirectory}${version}.zip`;

const isFile = (name: string) => /\.(?:dat|nbt)$/.test(name) || /entities\/.+\.mca$|region\/.+\.mca$/.test(name);
/** The place without the version's directory layout, so that the same data meets across versions. */
export const plainPath = (name: string): string => name.replace(/r\.-?\d+\.-?\d+\.mca$/, "*.mca");

/** Every saved NBT of a recorded world: file → its roots. A region has one per chunk. */
export function savedNbt(version: string): Map<string, NbtCompound[]> {
  const files = new Map<string, NbtCompound[]>();
  for (const entry of new AdmZip(recordedZip(version)).getEntries()) {
    if (entry.isDirectory || !isFile(entry.entryName)) continue;
    const data = new Uint8Array(entry.getData()), name = plainPath(entry.entryName);
    const roots = files.get(name) ?? [];
    if (name.endsWith(".mca")) {
      const region = data.length ? new RegionFile(data, decompress) : undefined;
      for (let i = 0; region && i < 1024; i++) { const chunk = region.chunk(i % 32, i >> 5); if (chunk) roots.push(chunk); }
    } else roots.push(readNbt(decompress("gzip", data), "java").tag);
    files.set(name, roots);
  }
  return files;
}

/** Keys that are data, not a layout: their names are shown as `*`. */
const named = /(?:^|\/)(?:contents|GameRules|game_rules|DisplaySlots|CustomBossEvents|custom_boss_events|components|References|starts|Heightmaps|Properties|properties|dimensions)$/;
/** `path:type` of every value, with the block entity or entity type in place of the list index. */
export function shape(tag: NbtTag, path = "", out = new Set<string>()): Set<string> {
  if (tag.type === "compound") {
    if (!tag.value.size) out.add(`${path}:{}`);
    for (const [key, value] of tag.value) shape(value, `${path}/${named.test(path) ? "*" : key}`, out);
  } else if (tag.type === "list") {
    if (!tag.value.length) out.add(`${path}[]:empty`);
    for (const value of tag.value) {
      const id = /(?:block_entities|[Ee]ntities)$/.test(path) ? child(value, "id")?.value : undefined;
      shape(value, `${path}[${typeof id === "string" ? id : ""}]`, out);
    }
  } else out.add(`${path}:${tag.type}`);
  return out;
}

const tables = () => JSON.parse(readFileSync(paths.mappings, "utf8")) as MappingTables;
const cached = <T>(make: () => T) => { let value: T | undefined; return () => value ??= make(); };
const mappingTables = cached(tables), lookup = cached(() => new MappingLookup(mappingTables())), defaults = cached(() => loadBlockDefaults(paths.blocksReport));

/** Seeds and UUIDs differ from world to world, and entities come in any order. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, one: unknown) => key === "uuid" || key === "vehicle" ? undefined
  : typeof one === "bigint" ? Number(one) : one instanceof Map ? Object.fromEntries(one) : one instanceof Set ? [...one] : one).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")) as unknown;
/** Lists whose order differs between versions, by what identifies an entry. */
const keyed = <T>(values: readonly T[], key: (value: T) => string): Record<string, T> => Object.fromEntries(values.map(value => [key(value), value] as const).sort(([a], [b]) => a < b ? -1 : 1));
const placeOf = (value: { pos?: readonly number[]; slot?: number | undefined }) => `${value.pos?.join(" ")}${value.slot === undefined ? "" : ` #${value.slot}`}`;

/** What the converter takes from a saved world, reader by reader. A reader that throws gives its message. */
export function readings(directory: string): Record<string, unknown> {
  const world = new JavaWorld(directory), version = world.dataVersion();
  const chunks = [...world.chunks("minecraft:overworld")];
  const tables = mappingTables(), mappings = lookup(), known = defaults();
  const placedItems = emptyPlacedItemReport(), savedBlocks: SavedBlocks = { issues: [], loot: [] };
  const placed = () => collectPlacedEntities(world, false, version, tables.items ?? [], mappings);
  const inChunks = <T>(read: (chunk: NbtCompound) => T[]) => chunks.flatMap(read);
  const all: Record<string, () => unknown> = {
    dimensions: () => world.dimensions(),
    scoreboard: () => keyed(world.scoreboard().map(({ scores, ...rest }) => ({ ...rest, scores: keyed(scores, one => /-.{4}-/.test(one.participant) ? "<uuid>" : one.participant) })), one => one.objective),
    teams: () => keyed(world.teams(), one => one.name),
    gameRules: () => { const { settings, report, ...rest } = collectInitialGameRules(world); return { settings: Object.fromEntries([...settings].map(([key, tag]) => [key, nbtToPlain(tag)]).sort()), issues: keyed(report?.issues ?? [], one => one.name), covered: keyed(report?.covered ?? [], one => one.name), ...rest }; },
    settings: () => { const { settings, ...rest } = collectInitialWorldSettings(directory); return { ...rest, settings: Object.fromEntries([...settings].map(([key, tag]) => [key, nbtToPlain(tag)])) }; },
    worldBorders: () => keyed(world.worldBorders(), one => one.dimension ?? "all"),
    forcedChunks: () => Object.fromEntries([...world.forcedChunks()].map(([dimension, list]) => [dimension, list.map(({ x, z }) => `${x},${z}`).sort()])),
    storage: () => ({ values: Object.fromEntries([...world.storage()].map(([id, value]) => [id, nbtToPlain(value)]).sort()), errors: collectInitialStorage(world).storageErrors }),
    bossbars: () => { const { bossbars, report } = collectInitialBossbars(world); return { bars: Object.fromEntries(bossbars.map(([id, bar]) => [id, nbtToPlain(deserializeStorage(bar))])), report }; },
    schedules: () => collectInitialSchedules(world),
    generated: () => world.generatedStructures(),
    datapacks: () => readJavaValidationContext(directory).datapacks.length,
    commandBlocks: () => keyed(inChunks(chunk => commandBlocksInChunk(chunk, "minecraft:overworld", known)), placeOf),
    blocks: () => Object.fromEntries(inChunks(blockEntities).map(entity => ["x", "y", "z"].map(key => Number(child(entity, key)?.value)) as [number, number, number])
      .concat([[32, -58, 0], [33, -58, 0], [34, -58, 0], [35, -58, 0], [42, -58, 4], [40, -58, 6], [50, -58, 3], [52, -58, 3], [54, -58, 3], [32, -59, 0], [32, 10, 0]])
      .sort((a, b) => a[2] - b[2] || a[0] - b[0]).map(pos => [pos.join(" "), blockAt(chunks.find(chunk => Number(child(chunk, "xPos")?.value) === pos[0] >> 4)!, ...pos, known) ?? null])),
    placedItems: () => ({ restores: keyed(inChunks(chunk => placedItemsInChunk(chunk, "minecraft:overworld", version, placedItems, mappings)).map(({ pos, slot, item }) => ({ pos, slot, item })), placeOf),
      issues: placedItems.issues.map(({ kind, pos, slots, item, within, fields }) => `${pos.join(" ")} #${slots?.join() ?? ""} ${[...within ?? [], item].join(" > ")}: ${kind} ${fields.join(", ")}`).sort(), items: placedItems.items }),
    savedBlocks: () => { for (const chunk of chunks) savedBlocksInChunk(chunk, "minecraft:overworld", savedBlocks, known); return { issues: keyed(savedBlocks.issues, placeOf), loot: keyed(savedBlocks.loot, placeOf) }; },
    ticks: () => keyed(inChunks(chunk => savedTicksInChunk(chunk, "minecraft:overworld", mappings, known)).map(({ pos, block }) => ({ pos, block })), placeOf),
    containerLocks: () => keyed(inChunks(chunk => containerLocksInChunk(chunk, "minecraft:overworld", undefined, version, known).issues), placeOf),
    loadBlocks: () => inChunks(chunk => loadBlocksInChunk(chunk, "minecraft:overworld", known).table),
    entities: () => { const { entities, frames, paintingTags } = placed(); return Object.fromEntries([...entities, ...frames.map(({ entity }) => entity)].filter(({ tags }) => tags.includes("w")).map(entity => [entity.tags.filter(tag => tag !== "w").join() || entity.type, {
      ...entity, ...Object.fromEntries((["displayNbt", "markerNbt", "interactionNbt"] as const).filter(key => entity[key]).map(key => [key, nbtToPlain(parseSnbt(entity[key]!))])),
    }] as const).concat(paintingTags.map(({ tags, motif, facing, pos }) => [tags.filter(tag => tag !== "w").join(), { motif, facing, pos }] as never)).sort(([a], [b]) => a < b ? -1 : 1)); },
    entityReport: () => { const { report } = placed(); const natural = "minecraft:strider"; const line = ({ type, field, reason }: { type: string; field: string; reason: string }) => `${type} ${field}: ${reason}`; return { skipped: report.skipped.filter(({ type }) => type !== natural).map(line).sort(), fields: report.fields.filter(({ type }) => type !== natural).map(line).sort(), frameItems: report.frameItems }; },
  };
  return Object.fromEntries(Object.entries(all).map(([id, read]) => {
    try { return [id, plain(read())]; } catch (error) { return [id, { error: error instanceof Error ? error.message : String(error) }]; }
  }));
}

/** The report of the whole conversion before Chunker runs, with the grammar of the version. */
export const conversionReport = (directory: string, rewrite: RewriteResources): unknown => plain(analyzeWorldConversion(directory, { java: paths.java, chunkerJar: `${paths.servers}/tools/chunker-cli-1.22.1.jar`, rewrite }));

/** `path: before → after` of the values that differ. */
export function differences(before: unknown, after: unknown, path = ""): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every(one => typeof one === "string");
  if (texts(before) && texts(after)) return [...before.filter(one => !after.includes(one)).map(one => `${path}: - ${one}`), ...after.filter(one => !before.includes(one)).map(one => `${path}: + ${one}`)];
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
  if (!isObject(before) || !isObject(after) || Array.isArray(before) !== Array.isArray(after)) return [`${path}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key => differences(before[key], after[key], path ? `${path}.${key}` : key));
}
