// 表示モデルのテクスチャの参照の出所を比べる（#1799）。Java の ID から BE のテクスチャのパスを何種まで引けるかを候補ごとに数える。
// 計測だけに使い、変換器からは呼ばない。入力は読むだけで、出力は ID と件数だけ（BE のパスは出さない）。
// 使い方:
//   node tools/display-texture-sources.ts <資料のディレクトリ> [ID ...]
//
// 資料のディレクトリに置くもの（リポジトリの外に置く。取得のしかたは docs/findings の 1799 の記録）:
//   samples/blocks.json, samples/terrain_texture.json, samples/item_texture.json, samples/tree.json（GitHub の tree API の応答）
//   client/assets/minecraft/（Java 26.3 の client.jar の blockstates・items・models）
//   packconverter/textures.json
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
const isObject = (value: Json | undefined): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const root = join(import.meta.dirname, "..");
const [dir, ...asked] = process.argv.slice(2);
if (!dir) throw new Error("usage: node tools/display-texture-sources.ts <sources> [ID ...]");

/** Bedrock JSON has comments and trailing commas. */
function relaxed(file: string): JsonObject {
  const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, (_, string?: string) => string ?? "")
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string?: string) => string ?? "")) as JsonObject;
}
const strings = (value: Json | undefined): string[] => typeof value === "string" ? [value]
  : Array.isArray(value) ? value.flatMap(strings) : isObject(value) ? Object.values(value).flatMap(strings) : [];

const mappings = JSON.parse(readFileSync(join(root, "servers", "mappings", "mappings.json"), "utf8")) as {
  blocks: { java: { id: string }; bedrock: { id: string } }[]; items: { javaId: string; bedrockId: string; bedrockData?: number }[];
};
const short = (id: string) => id.replace(/^minecraft:/, "");
const bedrockBlocks = new Map<string, Set<string>>();
for (const { java, bedrock } of mappings.blocks) {
  const id = short(java.id);
  bedrockBlocks.set(id, (bedrockBlocks.get(id) ?? new Set()).add(short(bedrock.id)));
}
const bedrockItems = new Map(mappings.items.map(({ javaId, bedrockId, bedrockData }) => [short(javaId), { id: short(bedrockId), data: bedrockData }]));

const files = new Set((JSON.parse(readFileSync(join(dir, "samples", "tree.json"), "utf8")) as { tree: { path: string }[] }).tree
  .flatMap(({ path }) => /^resource_pack\/(textures\/.+)\.(?:png|tga)$/.exec(path)?.[1] ?? []));
const sampleBlocks = relaxed(join(dir, "samples", "blocks.json"));
const terrain = relaxed(join(dir, "samples", "terrain_texture.json")).texture_data as JsonObject;
const icons = relaxed(join(dir, "samples", "item_texture.json")).texture_data as JsonObject;

const serverBlocks = new Set<string>();
for (const file of globSync(join(root, "servers", "bedrock-*", "resource_packs", "*", "blocks.json"))) {
  for (const [id, block] of Object.entries(relaxed(file))) if (isObject(block) && block.textures !== undefined) serverBlocks.add(id);
}

/** Every texture that `textures` of an entry names, with the choices that a block state makes. */
const paths = (entry: Json | undefined): string[] => isObject(entry)
  ? (Array.isArray(entry.textures) ? entry.textures : [entry.textures]).flatMap(value => isObject(value) ? strings(value.path) : strings(value)) : [];

/** Bedrock samples: block -> short names -> paths. A short name with several paths needs a choice that the files do not explain. */
function sampleBlock(id: string): { found: string[]; choice: boolean } | undefined {
  const block = sampleBlocks[id];
  if (!isObject(block) || block.textures === undefined) return;
  const sets = strings(block.textures).map(name => paths(isObject(terrain[name]) ? terrain[name] : undefined));
  if (!sets.length || sets.some(set => !set.length)) return;
  return { found: [...new Set(sets.flat())], choice: sets.some(set => new Set(set).size > 1) };
}
function sampleIcon({ id, data }: { id: string; data: number | undefined }) {
  const found = paths(icons[id]);
  return found.length ? { found: [found[data ?? 0] ?? found[0]!], choice: found.length > 1 } : undefined;
}

/** Java client: the textures on the faces of the models. */
const assets = join(dir, "client", "assets", "minecraft");
const readAsset = (path: string): JsonObject | undefined => existsSync(join(assets, path)) ? JSON.parse(readFileSync(join(assets, path), "utf8")) as JsonObject : undefined;
function modelTextures(model: string): string[] | undefined {
  const textures: JsonObject = {};
  let elements: Json | undefined, generated = false;
  for (let name: string | undefined = short(model); name;) {
    if (name.startsWith("builtin/")) { generated ||= name === "builtin/generated"; break; }
    const file = readAsset(`models/${name}.json`);
    if (!file) return;
    for (const [key, value] of Object.entries(isObject(file.textures) ? file.textures : {})) textures[key] ??= value;
    elements ??= file.elements;
    name = typeof file.parent === "string" ? short(file.parent) : undefined;
  }
  const resolve = (value: Json | undefined): string | undefined => {
    for (let depth = 0; depth < 16; depth++) {
      if (isObject(value)) value = value.sprite;
      if (typeof value !== "string") return;
      if (!value.startsWith("#")) return short(value);
      value = textures[value.slice(1)];
    }
    return;
  };
  const used = generated ? Object.keys(textures).filter(key => /^layer\d+$/.test(key)).map(key => `#${key}`)
    : Array.isArray(elements) ? elements.flatMap(element => isObject(element) && isObject(element.faces) ? Object.values(element.faces).flatMap(face => isObject(face) ? strings(face.texture) : []) : []) : [];
  const found = [...new Set(used)].map(value => resolve(value.startsWith("#") ? value : `#${value}`));
  return found.length && found.every(value => value !== undefined) ? [...new Set(found as string[])] : undefined;
}
function modelNames(value: Json | undefined): string[] {
  if (Array.isArray(value)) return value.flatMap(modelNames);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, next]) => key === "model" && typeof next === "string" ? [next] : modelNames(next));
}
const hasSpecial = (value: Json | undefined): boolean => Array.isArray(value) ? value.some(hasSpecial)
  : isObject(value) && (value.type === "minecraft:special" || Object.values(value).some(hasSpecial));
function javaTextures(id: string, kind: "block" | "item"): string[] | undefined {
  const definition = readAsset(`${kind === "item" ? "items" : "blockstates"}/${id}.json`);
  if (!definition || hasSpecial(definition)) return; // Heads, chests and the like are drawn by code.
  const found = [...new Set(modelNames(definition))].map(modelTextures);
  const drawn = found.filter(value => value !== undefined);
  return drawn.length === found.length && drawn.length ? [...new Set(drawn.flat())] : undefined;
}

/** PackConverter: Java texture -> Bedrock textures. A name that is not in the table stays the same, as in its code. */
const converter = new Map<string, string[]>();
(function flatten(value: Json, key: string, parent: string) {
  if (isObject(value)) for (const [name, next] of Object.entries(value)) flatten(next, key ? `${key}/${name}` : name, key);
  else converter.set(key, strings(value).map(path => parent ? `${parent}/${path}` : path));
})(JSON.parse(readFileSync(join(dir, "packconverter", "textures.json"), "utf8")) as Json, "", "");
const bedrockFolder = (path: string) => `textures/${path.replace(/^block\//, "blocks/").replace(/^item\//, "items/")}`;
const converted = (texture: string) => (converter.get(texture) ?? [texture]).map(bedrockFolder);

/** code: the model has no faces in Java either (heads, chests, signs), so the texture that Bedrock lists is only for its particles. */
type Verdict = "yes" | "choice" | "code" | "no";
interface Row { id: string; server: boolean; rule: Verdict; samples: Verdict; converterByName: Verdict; converterByModel: Verdict; agree?: boolean }
const exist = (found: readonly string[]) => found.length > 0 && found.every(path => files.has(path));

function row(id: string, kind: "block" | "item"): Row {
  const item = bedrockItems.get(id), blocks = [...bedrockBlocks.get(id) ?? []];
  const flat = kind === "item" && (javaTextures(id, "item")?.every(name => name.startsWith("item/")) ?? !blocks.length);
  const bedrock = flat && item ? [item.id] : blocks;
  const sample = flat ? item && sampleIcon({ id: item.id, data: item.data }) : (() => {
    const all = bedrock.map(sampleBlock);
    return all.length && all.every(value => value !== undefined) ? { found: [...new Set(all.flatMap(({ found }) => found))], choice: all.some(({ choice }) => choice) } : undefined;
  })();
  const java = javaTextures(id, kind), byModel = java?.map(converted);
  const folder = flat ? "item" : "block";
  const yes = (ok: boolean): Verdict => ok ? "yes" : "no";
  return {
    id, server: !flat && bedrock.length > 0 && bedrock.every(name => serverBlocks.has(name)),
    rule: yes(bedrock.length > 0 && exist(bedrock.map(name => `textures/${folder}s/${name}`))),
    samples: !sample || !exist(sample.found) ? "no" : !java ? "code" : sample.choice ? "choice" : "yes",
    converterByName: yes(converted(`${folder}/${id}`).some(path => files.has(path))),
    converterByModel: !byModel ? "no" : yes(byModel.every(found => found.some(path => files.has(path)))),
    ...(byModel && sample && !sample.choice && { agree: byModel.every(found => found.some(path => sample.found.includes(path))) }),
  };
}

const count = (rows: readonly Row[], key: "rule" | "samples" | "converterByName" | "converterByModel", verdict: Verdict = "yes") => rows.filter(row => row[key] === verdict).length;
function summary(name: string, rows: readonly Row[]) {
  const compared = rows.filter(({ agree }) => agree !== undefined);
  console.log(JSON.stringify({ name, total: rows.length, serverShortName: rows.filter(({ server }) => server).length, rule: count(rows, "rule"),
    samples: count(rows, "samples"), samplesNeedChoice: count(rows, "samples", "choice"), samplesCodeDrawn: count(rows, "samples", "code"), converterByName: count(rows, "converterByName"), converterByModel: count(rows, "converterByModel"),
    either: rows.filter(row => row.samples === "yes" || row.converterByModel === "yes").length, compared: compared.length, agree: compared.filter(({ agree }) => agree).length }));
}
if (asked.length) {
  const rows = asked.map(id => row(short(id), bedrockItems.has(short(id)) ? "item" : "block"));
  for (const entry of rows) console.log(JSON.stringify(entry));
  summary("asked", rows);
} else {
  const air = new Set(["air", "cave_air", "void_air"]);
  const blocks = [...bedrockBlocks.keys()].filter(id => !air.has(id)).map(id => row(id, "block"));
  const items = [...bedrockItems.keys()].filter(id => !air.has(id)).map(id => row(id, "item"));
  summary("blocks", blocks);
  summary("items", items);
  for (const [name, rows] of [["blocks", blocks], ["items", items]] as const) {
    console.log(`${name} missing by model:`, rows.filter(row => row.converterByModel !== "yes").map(({ id }) => id).join(" "));
    console.log(`${name} drawn, but missing by model:`, rows.filter(row => row.converterByModel === "no" && row.samples !== "code" && javaTextures(row.id, name === "blocks" ? "block" : "item")).map(({ id }) => id).join(" "));
    console.log(`${name} disagree:`, rows.filter(row => row.agree === false).map(({ id }) => id).join(" "));
  }
}
