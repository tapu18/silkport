// Tier3 の検証（#978）が使う本文の読み出し。元の本文はワールドから、書き直しは書き直しのディレクトリから取り、
// 取り込み（tier3-rewrites.ts）と同じ検査を通したハッシュを付ける。シナリオに本文を手で写さないため。
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandBlockInfo } from "@je2be/core";
import { groupCommandChains } from "./command-chains.ts";
import { readWorldCommandBlocks } from "./command-rewrite.ts";
import type { ConvertOptions } from "./convert.ts";
import { fixedJavaDataVersion, loadJavaGrammars } from "./java-grammars.ts";
import { JavaWorld } from "./java-world.ts";
import {
  definitionPath, jsonHash, originalChainHash, readBundleFile, readLayers, record, sha256, targetOf, targetPatch, type PartTarget, type Target,
} from "./tier3-rewrites.ts";
import { readJavaValidationContext } from "./validation-context.ts";

type Position = CommandBlockInfo["pos"];
type Entry = Record<string, unknown>;

/** 対象のほかに、シナリオが元のワールドから取り込むもの */
export interface Tier3WorldRefs {
  functions?: readonly string[];
  /** `data/<名前空間>/recipe/<パス>.json` など */
  definitions?: readonly string[];
  chains?: readonly { dimension?: string; head: Position }[];
}

export interface Tier3Chain { dimension: string; head: Position; blocks: readonly CommandBlockInfo[] }

export interface Tier3Original {
  target: Target;
  /** 関数の ID → 行 */
  functions: Record<string, string[]>;
  /** `data/…` のパス → JSON の本文 */
  definitions: Record<string, string>;
  chains: Tier3Chain[];
  /** 本文が呼ぶのに、取り込んでいないワールドの関数。シナリオの範囲の漏れの手がかり */
  omittedFunctions: string[];
}

export interface Tier3Rewrite {
  /** 書き直した関数の ID → 行。BE 側の実装が置き換える関数は入れない */
  functions: Record<string, string[]>;
  chains: { dimension: string; head: Position; commands: string[] }[];
  /** 無効化する定義の `data/…` のパス */
  removed: string[];
  implementations: { functions: string[]; source: string }[];
  /** 取り込みが検証記録と突き合わせるハッシュ */
  sha256: string;
  /** rewrites.json の項目に書く、ファイルごとのハッシュ */
  generated: Entry;
}

/** rewrites.json から項目を1件読む */
export function readTier3Item(root: string, id: string): Entry {
  const manifest = record(JSON.parse(readFileSync(join(root, "rewrites.json"), "utf8")));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.rewrites)) throw new Error("rewrites.json の形式が不正です（schemaVersion: 1）");
  const found = manifest.rewrites.map(record).filter(entry => entry.id === id);
  if (found.length !== 1) throw new Error(`rewrites.json に ID が ${id} の項目が ${found.length} 件あります（1件必要）`);
  return found[0]!;
}

/** 検証の結果を項目に書く。検証中に変わったほかの内容は、今のファイルのまま残す */
export function writeTier3Item(root: string, id: string, generated: Entry, verification: Entry): void {
  const file = join(root, "rewrites.json");
  readTier3Item(root, id);
  const manifest = JSON.parse(readFileSync(file, "utf8")) as { rewrites: Entry[] };
  const entry = manifest.rewrites.find(item => item.id === id)!;
  const { parts, ...rest } = generated;
  Object.assign(entry, rest);
  if (Array.isArray(parts)) {
    const current = Array.isArray(entry.parts) ? entry.parts : [];
    entry.parts = parts.map((part, index) => ({ ...record(current[index]), ...record(part) }));
  }
  entry.verification = verification;
  writeFileSync(`${file}.tmp`, JSON.stringify(manifest, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
}

const partsOf = (target: Target): PartTarget[] => target.kind === "composite" ? target.targets : [target];

/** Java は \n・\r・\r\n のどれでも行を分ける */
function lines(bytes: Buffer): string[] {
  const result = bytes.toString("utf8").split(/\r\n|[\r\n]/);
  if (result.at(-1) === "") result.pop();
  return result;
}

function openWorld(source: string) {
  const { world, datapacks, dataVersion } = readJavaValidationContext(source);
  const grammars = loadJavaGrammars();
  const directory = grammars.find(grammar => grammar.dataVersion === (dataVersion ?? fixedJavaDataVersion))?.source.functionDirectory;
  if (!directory) throw new Error("関数のディレクトリを決める Java 文法がありません");
  const layers = datapacks.map(path => readLayers(path, grammars, dataVersion));
  const functionPath = (id: string): string => {
    const [namespace, path] = id.split(":");
    return `data/${namespace}/${directory}/${path}.mcfunction`;
  };
  return {
    functionPath,
    /** 後に有効なパックほど優先される */
    find(relative: string): Buffer | undefined {
      for (const layer of [...layers].reverse()) {
        if (layer.unselected && layer.inOverlay(relative)) throw new Error(`使われるオーバーレイを決められません: ${relative}`);
        const found = layer.find(relative);
        if (found) return found.bytes;
      }
      return undefined;
    },
    inPack: (pack: string, relative: string): Buffer | undefined => layers[datapacks.indexOf(join(world, "datapacks", pack))]?.find(relative)?.bytes,
  };
}

function readChain(source: string, opts: ConvertOptions, dimension: string, head: Position): Tier3Chain {
  if (!opts.rewrite) throw new Error("チェーンの読み出しにはコマンドの対応表が必要です");
  const group = groupCommandChains(readWorldCommandBlocks(new JavaWorld(source), opts.rewrite, dimension))
    .find(({ blocks }) => blocks[0].pos.join() === head.join());
  if (!group || group.reason) throw new Error(`構成を確認できるチェーンがありません: ${dimension} ${head.join(" ")}`);
  return { dimension, head, blocks: group.blocks };
}

export function readTier3Target(entry: Entry): Target {
  const target = targetOf(entry.target);
  if (!target) throw new Error("rewrites.json の target が不正です");
  return target;
}

/** 対象と refs の、元のワールドの本文 */
export function readTier3Original(source: string, entry: Entry, refs: Tier3WorldRefs, opts: ConvertOptions): Tier3Original {
  const target = readTier3Target(entry);
  const world = openWorld(source);
  const functions: Record<string, string[]> = {};
  const definitions: Record<string, string> = {};
  const chains = new Map<string, Tier3Chain>();
  const addChain = (dimension: string, head: Position) => {
    const key = `${dimension} ${head.join()}`;
    if (!chains.has(key)) chains.set(key, readChain(source, opts, dimension, head));
  };
  const addDefinition = (path: string) => {
    const bytes = definitionPath.test(path) ? world.find(path) : undefined;
    if (!bytes) throw new Error(`ワールドに定義がありません: ${path}`);
    definitions[path] = bytes.toString("utf8");
  };
  for (const part of partsOf(target)) {
    if (part.kind === "chain") addChain(part.dimension, part.head);
    else if (part.kind === "definition") part.paths.forEach(addDefinition);
    else for (const id of part.functions) {
      const bytes = world.find(world.functionPath(id));
      if (bytes) functions[id] = lines(bytes);
    }
  }
  for (const id of refs.functions ?? []) {
    const bytes = world.find(world.functionPath(id));
    if (!bytes) throw new Error(`ワールドに関数がありません: ${id}`);
    functions[id] = lines(bytes);
  }
  for (const path of refs.definitions ?? []) addDefinition(path);
  for (const { dimension, head } of refs.chains ?? []) addChain(dimension ?? "minecraft:overworld", head);
  const text = [...Object.values(functions).flat(), ...Object.values(definitions), ...[...chains.values()].flatMap(({ blocks }) => blocks.map(({ command }) => command))].join("\n");
  const called = new Set([...text.matchAll(/\bfunction\s+([a-z0-9_.-]+:[a-z0-9_./-]*)/g)].map(match => match[1]!));
  return {
    target, functions, definitions, chains: [...chains.values()],
    omittedFunctions: [...called].filter(id => !functions[id] && world.find(world.functionPath(id))).sort(),
  };
}

/** 書き直しの本文を読み、取り込みと同じ検査を通す。ハッシュは項目に書かれた値によらず、今の本文から計算する */
export function readTier3Rewrite(source: string, root: string, entry: Entry, opts: ConvertOptions): Tier3Rewrite {
  const target = readTier3Target(entry);
  const world = openWorld(source);
  const result: Omit<Tier3Rewrite, "sha256" | "generated"> = { functions: {}, chains: [], removed: [], implementations: [] };
  const read = (path: string, maxBytes: number): Buffer => {
    try { return readBundleFile(root, path.split("/"), maxBytes); }
    catch (error) { throw new Error(`書き直しのファイルを読めません: ${path}（${error instanceof Error ? error.message : String(error)}）`); }
  };
  const original = (pack: string, relative: string): string | null => {
    const bytes = world.inPack(pack, relative);
    return bytes ? sha256(bytes) : null;
  };
  const generate = (part: PartTarget, raw: Entry): Entry => {
    if (part.kind === "chain") {
      const { blocks } = readChain(source, opts, part.dimension, part.head);
      const commands = raw.commands;
      if (!Array.isArray(commands) || !commands.every(command => typeof command === "string")) throw new Error("チェーンの書き直しには commands が必要です");
      result.chains.push({ dimension: part.dimension, head: part.head, commands });
      return { originalSha256: originalChainHash(blocks), sha256: jsonHash(commands) };
    }
    if (part.kind === "definition") {
      result.removed.push(...part.paths);
      return { files: part.paths.map(path => ({ path: `packs/${part.pack}/${path}`, originalSha256: original(part.pack, path), sha256: null })) };
    }
    if (part.kind === "function") {
      return { files: part.functions.map(id => {
        const relative = world.functionPath(id), path = `packs/${part.pack}/${relative}`;
        const bytes = read(path, 16 * 1024 * 1024);
        result.functions[id] = lines(bytes);
        return { path, originalSha256: original(part.pack, relative), sha256: sha256(bytes) };
      }) };
    }
    const bytes = read(part.script, 1024 * 1024);
    result.implementations.push({ functions: part.functions, source: bytes.toString("utf8") });
    return {
      files: part.functions.flatMap(id => {
        const relative = world.functionPath(id), originalSha256 = part.pack === undefined ? null : original(part.pack, relative);
        return originalSha256 === null ? [] : [{ path: `packs/${part.pack}/${relative}`, originalSha256, sha256: null }];
      }),
      script: { path: part.script, sha256: sha256(bytes) },
    };
  };
  const raws = Array.isArray(entry.parts) ? entry.parts.map(record) : [];
  const generated = target.kind === "composite" ? { parts: target.targets.map((part, index) => generate(part, raws[index] ?? {})) } : generate(target, entry);
  const filled = "parts" in generated
    ? { parts: (generated.parts as Entry[]).map((part, index) => ({ ...raws[index], ...part })) }
    : { ...entry, ...generated };
  return { ...result, sha256: targetPatch(source, root, opts, target, filled).digest, generated };
}
