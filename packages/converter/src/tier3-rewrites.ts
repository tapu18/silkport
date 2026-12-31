import { createHash } from "node:crypto";
import { constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, closeSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import AdmZip from "adm-zip";
import { blockEntities, child, nbt, rewriteRegion, type CommandBlockInfo } from "@je2be/core";
import { compileBedrockRewrite, type BedrockRewrite } from "./bedrock-rewrites.ts";
import { groupCommandChains } from "./command-chains.ts";
import { readWorldCommandBlocks } from "./command-rewrite.ts";
import { collectWarnings, reportSite, type ReportWarning } from "./convert-report.ts";
import { analyzeWorldConversion, type ConvertOptions } from "./convert.ts";
import { applyOverlays, readPackMetadata } from "./datapack-metadata.ts";
import { BEDROCK_DIMENSIONS, decompress, JavaWorld } from "./java-world.ts";
import { loadJavaGrammars, type JavaGrammarInstallation } from "./java-grammars.ts";
import { overriddenGrammarVersion } from "./world-grammar.ts";
import { readJavaValidationContext } from "./validation-context.ts";
import { copyWorldTree } from "./world-copy.ts";
import { readDatapackDirectory, readDatapackZip } from "./zip.ts";

type Position = CommandBlockInfo["pos"];
type FunctionTarget = { kind: "function"; pack: string; functions: string[] };
type ChainTarget = { kind: "chain"; dimension: string; head: Position };
/** JSON definitions the rewrite removes from a data pack, because functions or chains of the same item replace them. */
type DefinitionTarget = { kind: "definition"; pack: string; paths: string[] };
/**
 * Functions run by a Bedrock implementation (#1152). `pack` holds the Java functions it replaces; it may be left out
 * when the implementation only adds functions or handles events.
 */
type BedrockTarget = { kind: "bedrock"; pack?: string; functions: string[]; script: string };
export type PartTarget = FunctionTarget | ChainTarget | DefinitionTarget | BedrockTarget;
/** Parts that are verified together and adopted all or none (#1068). */
type CompositeTarget = { kind: "composite"; targets: PartTarget[] };
export type Target = Exclude<PartTarget, DefinitionTarget> | CompositeTarget;
type FileEntry = { path: string; originalSha256: string | null; sha256: string };
type Verification = { scenario: string; failedBefore: true; java: "passed" | "reference"; bedrock: "passed"; runs: number; converter: string; sha256: string };
export type Tier3Result = {
  id: string;
  target: Target | null;
  status: "adopted" | "unsupported";
  reason: string;
  summary?: string;
  differences: string[];
  verification: unknown;
};

export const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
export const jsonHash = (value: unknown): string => sha256(JSON.stringify(value));
export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const string = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
const hash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const segment = (name: string): boolean => !!name && name !== "." && name !== ".." && !/[\\/:\0]/.test(name);
const position = (value: unknown): value is Position => Array.isArray(value) && value.length === 3 && value.every(Number.isSafeInteger);

/** Definitions whose action warnings name the file. The plural directories are those of packs before Java 1.21. */
export const definitionPath = /^data\/([a-z0-9_.-]+)\/(recipe|advancement|predicate|loot_table)(s?)\/[a-z0-9_./-]*\.json$/;

const functionIds = (value: unknown): value is string[] => strings(value) && new Set(value).size === value.length && value.every(id => /^[a-z0-9_.-]+:[a-z0-9_./-]*$/.test(id));

function partOf(value: unknown): PartTarget | null {
  const { kind, pack, functions, paths, dimension, head, script } = record(value);
  if (kind === "function" && string(pack) && segment(pack) && functionIds(functions) && functions.length) {
    return { kind, pack, functions };
  }
  if (kind === "chain" && string(dimension) && BEDROCK_DIMENSIONS.has(dimension) && position(head)) return { kind, dimension, head };
  if (kind === "definition" && string(pack) && segment(pack) && strings(paths) && paths.length
    && new Set(paths).size === paths.length && paths.every(path => definitionPath.test(path) && path.split("/").every(segment))) {
    return { kind, pack, paths };
  }
  if (kind === "bedrock" && (pack === undefined || string(pack) && segment(pack)) && functionIds(functions)
    && string(script) && /^bedrock\/[a-z0-9_-]+\.ts$/.test(script)) {
    return { kind, ...(pack !== undefined && { pack }), functions, script };
  }
  return null;
}

export function targetOf(value: unknown): Target | null {
  const { kind, targets } = record(value);
  if (kind !== "composite") {
    const part = partOf(value);
    // Removing a definition alone would only hide its warning.
    return part?.kind === "definition" ? null : part;
  }
  if (!Array.isArray(targets)) return null;
  const parts = targets.map(partOf);
  return parts.every(part => part !== null) && parts.some(part => part.kind !== "definition") ? { kind, targets: parts } : null;
}

/** A Bedrock implementation cannot run in Java, so its record only says that Java gave the reference result. */
function verified(value: unknown, target: Target): value is Verification {
  const bedrockSide = (target.kind === "composite" ? target.targets : [target]).some(part => part.kind === "bedrock");
  const { scenario, failedBefore, java, bedrock, runs, converter, sha256 } = record(value);
  return string(scenario) && failedBefore === true && java === (bedrockSide ? "reference" : "passed") && bedrock === "passed"
    && typeof runs === "number" && Number.isSafeInteger(runs) && runs >= 3 && string(converter) && hash(sha256);
}

/** Read regular files under the bundle, with per-file limits and no resolution through links. */
export function readBundleFile(root: string, parts: string[], maxBytes: number): Buffer {
  let path = root;
  for (const part of parts.slice(0, -1)) {
    path = join(path, part);
    if (!lstatSync(path).isDirectory()) throw new Error("書き直しのディレクトリが不正です");
  }
  const fd = openSync(join(path, parts.at(-1)!), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("書き直しのファイル形式またはサイズが不正です");
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, null);
      if (!read) break;
      length += read;
    }
    if (length !== stat.size) throw new Error("読み込み中に書き直しのサイズが変わりました");
    return bytes.subarray(0, length);
  } finally { closeSync(fd); }
}

export type Patch = {
  keys: string[];
  digest: string;
  matches: (warning: ReportWarning) => boolean;
  apply: (copy: string) => void;
  /** The compiled Bedrock implementation, without the item's ID. */
  bedrock?: Omit<BedrockRewrite, "id">[];
  /** Removed definitions: each must be the site of an action warning the item lists. */
  removed?: ((where: string) => boolean)[];
};

/** Whether a data pack diagnostic is at this file, with or without a line or a character range. */
const atFile = (where: string, file: string): boolean => where === file || where.startsWith(file + ":") || where.startsWith(file + "（");

/** The files of a pack, and those among them that the world's version uses. */
export function readLayers(path: string, grammars: readonly JavaGrammarInstallation[], dataVersion: number | undefined) {
  const files = lstatSync(path).isFile() ? readDatapackZip(path) : readDatapackDirectory(path);
  // Laying the overlays keeps the buffers, so each one tells the file it was read from.
  const origins = new Map([...files].map(([key, bytes]) => [bytes, key]));
  const used = new Map(files);
  const diagnostics: Parameters<typeof applyOverlays>[5]["diagnostics"] = [];
  applyOverlays("", readPackMetadata(files), used, grammars, dataVersion, { diagnostics, omitted: new Set() });
  const inOverlay = (relative: string) => [...files.keys()].some(key => key.endsWith(`/${relative}`));
  const inAnyLayer = (relative: string) => files.has(relative) || inOverlay(relative);
  /** Without a known version, any overlay could be the one Java uses. */
  const unselected = diagnostics.some(({ reason }) => reason === "overlay selection unavailable");
  return {
    inAnyLayer, inOverlay, unselected,
    /** Whether Java uses, or could use, this file of the pack. */
    has: (relative: string): boolean => unselected ? inAnyLayer(relative) : used.has(relative),
    /** The bytes Java uses for a `data/…` path, and the path inside the pack they come from. */
    find(relative: string): { file: string; bytes: Buffer } | undefined {
      const bytes = used.get(relative);
      return bytes && { file: origins.get(bytes)!, bytes };
    },
  };
}

/** The pack a part changes, and the checks that its files are the ones Java uses. */
function openPack(source: string, opts: ConvertOptions, pack: string) {
  // The context gives the packs under the resolved world, so a relative source must be resolved the same way (#1174).
  const { world, datapacks, dataVersion } = readJavaValidationContext(source);
  const packIndex = datapacks.indexOf(join(world, "datapacks", pack));
  if (packIndex === -1) throw new Error("対象のデータパックが有効ではありません");
  const grammars = loadJavaGrammars();
  const override = opts.rewrite?.overrides?.commandsJson;
  const grammar = override ? overriddenGrammarVersion(grammars, dataVersion, override) : grammars.find(g => g.dataVersion === dataVersion);
  if (!grammar) throw new Error("関数のディレクトリを決める Java 文法がありません");
  const layers = datapacks.map(path => readLayers(path, grammars, dataVersion));
  const own = layers[packIndex]!;
  const checkHash = (path: string, relative: string, originalSha256: string | null) => {
    const original = own.find(relative);
    if ((original ? sha256(original.bytes) : null) !== originalSha256) throw new Error(`元のハッシュが一致しません: ${path}`);
    return original;
  };
  return {
    functionDirectory: grammar.source.functionDirectory,
    /** Check a function, and return the file to change: the last selected overlay's, or the pack's own (#1873). */
    checkFunction(path: string, relative: string, originalSha256: string | null): string {
      if (own.unselected && own.inOverlay(relative)) throw new Error(`使われるオーバーレイを決められない関数ファイルがあります: ${path}`);
      // An added function must be new to the packs below as well.
      if (layers.some((layer, index) => index !== packIndex && (originalSha256 === null || index > packIndex) && layer.has(relative))) {
        throw new Error(`別の有効なデータパックに同じ関数があります: ${path}`);
      }
      return checkHash(path, relative, originalSha256)?.file ?? relative;
    },
    /** Check a definition to remove: no other layer or pack may have it, because that one could take its place. */
    checkDefinition(path: string, relative: string, originalSha256: string): void {
      if (own.inOverlay(relative)) throw new Error(`オーバーレイに同じ定義ファイルがあります: ${path}`);
      if (layers.some((layer, index) => index !== packIndex && layer.inAnyLayer(relative))) throw new Error(`別の有効なデータパックに同じ定義があります: ${path}`);
      checkHash(path, relative, originalSha256);
    },
  };
}

/** Write or, for null, remove files of a folder or ZIP pack in the disposable copy. */
function changePack(copy: string, pack: string, changes: ReadonlyMap<string, Buffer | null>): void {
  const destination = join(copy, "datapacks", pack);
  if (lstatSync(destination).isFile()) {
    const archive = new AdmZip(destination);
    for (const [path, bytes] of changes) {
      // Setting empty data on an existing entry keeps its old content, so replace the entry itself.
      if (archive.getEntry(path)) archive.deleteEntry(path);
      if (bytes) archive.addFile(path, bytes);
    }
    archive.writeZip(destination);
    return;
  }
  for (const [path, bytes] of changes) {
    const file = join(destination, path);
    if (!bytes) { rmSync(file); continue; }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
}

/** Warnings at the functions' files, or in chains that reached them. */
const matchesFunctions = (pack: string, paths: readonly string[], ids: readonly string[]): Patch["matches"] => w =>
  (w.area === "datapack" && paths.some(path => atFile(w.where, `${pack} ${path}`)))
  || (w.area === "chain" && ids.some(id => w.where === `関数 ${id}` || w.where.startsWith(`関数 ${id}（`) || w.where.startsWith(`関数 ${id}／`)));

function functionPatch(source: string, root: string, opts: ConvertOptions, target: FunctionTarget, raw: unknown): Patch {
  const { pack, functions } = target;
  if (!Array.isArray(raw) || raw.length !== functions.length) throw new Error("対象関数ごとに files の項目が必要です");
  const { functionDirectory, checkFunction } = openPack(source, opts, pack);
  const remaining = new Set(functions);
  const files: FileEntry[] = [];
  const paths: string[] = [];
  const replacements = new Map<string, Buffer>();
  for (const value of raw) {
    const { path, originalSha256, sha256: replacementHash } = record(value);
    if (!string(path) || !(originalSha256 === null || hash(originalSha256)) || !hash(replacementHash)) throw new Error("files のパスまたはハッシュが不正です");
    const parts = path.split("/");
    const relative = parts.slice(2).join("/");
    const match = /^data\/([a-z0-9_.-]+)\/(functions?)\/([a-z0-9_./-]*)\.mcfunction$/.exec(relative);
    if (parts[0] !== "packs" || parts[1] !== pack || !parts.every(segment)
      || !match || match[2] !== functionDirectory || !remaining.delete(`${match[1]}:${match[3]}`)) throw new Error(`対象外の関数パスです: ${path}`);
    const file = checkFunction(path, relative, originalSha256);
    const bytes = readBundleFile(root, parts, 16 * 1024 * 1024);
    if (sha256(bytes) !== replacementHash) throw new Error(`書き直しのハッシュが一致しません: ${path}`);
    files.push({ path, originalSha256, sha256: replacementHash });
    paths.push(relative);
    replacements.set(file, bytes);
  }
  return {
    keys: files.map(({ path }) => path),
    digest: jsonHash([target.kind, pack, functions, files.map(f => [f.path, f.originalSha256, f.sha256])]),
    matches: matchesFunctions(pack, paths, functions),
    apply: copy => changePack(copy, pack, replacements),
  };
}

/**
 * Empty the replaced functions in the copy, so the analysis reads no Java lines of them, and compile the implementation.
 * The runtime calls the implementation instead of the empty function.
 */
function bedrockPatch(source: string, root: string, opts: ConvertOptions, target: BedrockTarget, { files: raw, script }: Record<string, unknown>): Patch {
  const { pack, functions, script: scriptPath } = target;
  if (!Array.isArray(raw) || raw.length && pack === undefined) throw new Error("置き換える関数のパックと files の項目が必要です");
  const added = new Set(functions);
  const opened = pack !== undefined && raw.length ? openPack(source, opts, pack) : undefined;
  const files = raw.map(value => {
    const { path, originalSha256, sha256: replacementHash } = record(value);
    const match = string(path) ? /^packs\/([^/]+)\/(data\/([a-z0-9_.-]+)\/(functions?)\/([a-z0-9_./-]*)\.mcfunction)$/.exec(path) : null;
    if (!match || match[1] !== pack || match[4] !== opened!.functionDirectory || !added.delete(`${match[3]}:${match[5]}`)) throw new Error(`対象外の関数パスです: ${String(path)}`);
    if (!hash(originalSha256) || replacementHash !== null) throw new Error(`BE 側で置き換える関数には元のハッシュと null の sha256 が必要です: ${match[0]}`);
    const file = opened!.checkFunction(match[0], match[2]!, originalSha256);
    return { path: match[0], relative: match[2]!, file, originalSha256 };
  });
  if (added.size) {
    const exists = packFunctions(source);
    for (const id of added) if (exists(id)) throw new Error(`既存の関数を置き換えるには files の項目が必要です: ${id}`);
  }
  const { path, sha256: scriptHash } = record(script);
  if (path !== scriptPath || !hash(scriptHash)) throw new Error("script のパスまたはハッシュが不正です");
  const bytes = readBundleFile(root, scriptPath.split("/"), 1024 * 1024);
  if (sha256(bytes) !== scriptHash) throw new Error(`書き直しのハッシュが一致しません: ${scriptPath}`);
  return {
    keys: [scriptPath, ...files.map(file => file.path), ...[...added].map(id => `関数 ${id}`)],
    digest: jsonHash([target.kind, pack ?? null, functions, files.map(f => [f.path, f.originalSha256]), scriptPath, scriptHash]),
    matches: matchesFunctions(pack ?? "", files.map(file => file.relative), functions),
    apply: copy => { if (files.length) changePack(copy, pack!, new Map(files.map(({ file }) => [file, Buffer.alloc(0)]))); },
    bedrock: [{ functions, code: compileBedrockRewrite(bytes.toString("utf8"), functions) }],
  };
}

/** Whether an enabled pack has the function, in the layers the world's version uses. */
function packFunctions(source: string): (id: string) => boolean {
  const { datapacks, dataVersion } = readJavaValidationContext(source);
  const grammars = loadJavaGrammars();
  const layers = datapacks.map(path => readLayers(path, grammars, dataVersion));
  return id => {
    const [namespace, path] = id.split(":");
    return layers.some(layer => ["function", "functions"].some(directory => layer.has(`data/${namespace}/${directory}/${path}.mcfunction`)));
  };
}

function definitionPatch(source: string, opts: ConvertOptions, target: DefinitionTarget, raw: unknown): Patch {
  const { pack, paths } = target;
  if (!Array.isArray(raw) || raw.length !== paths.length) throw new Error("無効化する定義ごとに files の項目が必要です");
  const { functionDirectory, checkDefinition } = openPack(source, opts, pack);
  const files = raw.map((value, index) => {
    const { path, originalSha256, sha256: replacementHash } = record(value);
    const relative = paths[index]!;
    if (path !== `packs/${pack}/${relative}`) throw new Error(`対象外の定義パスです: ${String(path)}`);
    if (!hash(originalSha256) || replacementHash !== null) throw new Error(`無効化する定義には元のハッシュと null の sha256 が必要です: ${path}`);
    const [, namespace, , plural] = definitionPath.exec(relative)!;
    if ((plural === "s") !== (functionDirectory === "functions")) throw new Error(`この Java 版が読まない定義パスです: ${path}`);
    // Without the override, Java would use its own definition again.
    if (namespace === "minecraft") throw new Error(`minecraft 名前空間の定義は無効化できません: ${path}`);
    checkDefinition(path, relative, originalSha256);
    return { path, originalSha256 };
  });
  const sites = paths.map(path => (where: string) => atFile(where, `${pack} ${path}`));
  return {
    keys: files.map(({ path }) => path),
    digest: jsonHash([target.kind, pack, files.map(f => [f.path, f.originalSha256, null])]),
    matches: w => w.area === "datapack" && sites.some(site => site(w.where)),
    apply: copy => changePack(copy, pack, new Map(paths.map(path => [path, null]))),
    removed: sites,
  };
}

/** Hash topology and original command text in execution order, including the enclosing dimension. */
export function originalChainHash(blocks: readonly CommandBlockInfo[]): string {
  return jsonHash(blocks.map(b => [b.dimension, b.pos, b.kind, b.facing, b.conditional, b.auto, b.command]));
}

/** Replace the commands of command blocks in a disposable world. */
export function writeBlockCommands(copy: string, dimension: string, commands: readonly (readonly [Position, string])[]): void {
  const byRegion = new Map<string, Map<string, string>>();
  for (const [pos, command] of commands) {
    const region = `r.${Math.floor(pos[0] / 512)}.${Math.floor(pos[2] / 512)}.mca`;
    if (!byRegion.has(region)) byRegion.set(region, new Map());
    byRegion.get(region)!.set(pos.join(), command);
  }
  const regionDir = join(new JavaWorld(copy).dimensionDir(dimension), "region");
  for (const [region, replacements] of byRegion) {
    const file = join(regionDir, region);
    const rewritten = rewriteRegion(readFileSync(file), decompress, deflateSync, chunk => {
      let changed = false;
      for (const entity of blockEntities(chunk)) {
        const id = child(entity, "id");
        if (id?.type !== "string" || id.value !== "minecraft:command_block") continue;
        const key = ["x", "y", "z"].map(axis => child(entity, axis)?.value).join();
        const command = replacements.get(key);
        if (command === undefined) continue;
        entity.value.set("Command", nbt.string(command));
        replacements.delete(key);
        changed = true;
      }
      return changed ? chunk : undefined;
    });
    if (!rewritten || replacements.size) throw new Error("チェーンのコマンドブロックを書き換えられません");
    writeFileSync(file, rewritten);
  }
}

function chainPatch(source: string, opts: ConvertOptions, target: ChainTarget, entry: Record<string, unknown>): Patch {
  const { dimension, head } = target;
  const world = new JavaWorld(source);
  const groups = groupCommandChains(readWorldCommandBlocks(world, opts.rewrite!, dimension));
  const group = groups.find(({ blocks }) => blocks[0].pos.join() === head.join());
  if (!group || group.reason) throw new Error("開始座標に構成を確認できるチェーンがありません");
  const { blocks } = group;
  const { commands, originalSha256, sha256: replacementHash } = entry;
  if (originalChainHash(blocks) !== originalSha256) throw new Error("元のチェーンのハッシュが一致しません");
  if (!strings(commands) || commands.length !== blocks.length || commands.some(command => /[\r\n\0]/.test(command))) {
    throw new Error("元のチェーンと同じ数の1行コマンドが必要です");
  }
  if (jsonHash(commands) !== replacementHash) throw new Error("書き直したチェーンのハッシュが一致しません");
  const locations = blocks.map(block => reportSite(dimension, block.pos));
  return {
    keys: locations,
    digest: jsonHash([target.kind, dimension, head, originalSha256, replacementHash]),
    matches: w => (w.area === "chain" || w.area === "command_block") && locations.some(site =>
      w.where === site || [" から ", "（", "／", " の "].some(suffix => w.where.startsWith(site + suffix))),
    apply: copy => writeBlockCommands(copy, dimension, blocks.map(({ pos }, index) => [pos, commands[index]!])),
  };
}

function partPatch(source: string, root: string, opts: ConvertOptions, target: PartTarget, entry: Record<string, unknown>): Patch {
  if (target.kind === "function") return functionPatch(source, root, opts, target, entry.files);
  if (target.kind === "bedrock") return bedrockPatch(source, root, opts, target, entry);
  return target.kind === "chain" ? chainPatch(source, opts, target, entry) : definitionPatch(source, opts, target, entry.files);
}

/** Every part is checked against the same source before any of them is applied to the copy. */
function compositePatch(source: string, root: string, opts: ConvertOptions, { targets }: CompositeTarget, raw: unknown): Patch {
  if (!Array.isArray(raw) || raw.length !== targets.length) throw new Error("対象ごとに parts の項目が必要です");
  const functions = targets.flatMap(target => target.kind === "function" || target.kind === "bedrock" ? target.functions : []);
  if (new Set(functions).size !== functions.length) throw new Error("1つの書き直しの中で対象が重なります");
  const patches = targets.map((target, index) => partPatch(source, root, opts, target, record(raw[index])));
  const keys = patches.flatMap(patch => patch.keys);
  if (new Set(keys).size !== keys.length) throw new Error("1つの書き直しの中で対象が重なります");
  return {
    keys,
    digest: jsonHash(["composite", patches.map(patch => patch.digest)]),
    matches: w => patches.some(patch => patch.matches(w)),
    apply: copy => { for (const patch of patches) patch.apply(copy); },
    removed: patches.flatMap(patch => patch.removed ?? []),
    bedrock: patches.flatMap(patch => patch.bedrock ?? []),
  };
}

/** Check an item's bodies and hashes against the source world, without its verification record. */
export const targetPatch = (source: string, root: string, opts: ConvertOptions, target: Target, entry: Record<string, unknown>): Patch =>
  target.kind === "composite" ? compositePatch(source, root, opts, target, entry.parts) : partPatch(source, root, opts, target, entry);

/** Warnings a rewrite can list as resolved: actions, and cautions whose target other lines may use (#2107). */
const targetWarnings = (source: string, opts: ConvertOptions): ReportWarning[] =>
  collectWarnings(analyzeWorldConversion(source, opts)).filter(w => w.severity !== "info");

/** Preserve multiplicity, and ignore only line/column shifts within the same function and diagnostic. */
function warningKey(w: ReportWarning): string {
  const where = w.area === "datapack" && w.what !== undefined
    ? w.where.replace(/(\.mcfunction):\d+(?:（\d+〜\d+ 文字目）)?$/, "$1")
    : w.where;
  return JSON.stringify([w.area, w.code, where, w.what, w.detail]);
}

/** Only actions must not remain or appear. Cautions are checked by checkCautions when the item lists them. */
function checkActions(before: ReportWarning[], after: ReportWarning[], matches: Patch["matches"]): void {
  const remaining = new Map<string, number>();
  for (const warning of before) {
    if (warning.severity !== "action" || matches(warning)) continue;
    const key = warningKey(warning);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  for (const warning of after) {
    if (warning.severity !== "action") continue;
    const key = warningKey(warning);
    const count = remaining.get(key) ?? 0;
    if (count === 0) throw new Error(`新しい、または対象に残った要対応: ${warning.code} ${warning.where}`);
    remaining.set(key, count - 1);
  }
}

/**
 * Each listed caution must be gone. A changed line gives its caution another text and place, so count those of the same
 * code in the whole target, apart from those that only change the looks.
 */
function checkCautions(listed: Iterable<ReportWarning>, before: ReportWarning[], after: ReportWarning[], matches: Patch["matches"]): void {
  const cautions = [...listed].filter(w => w.severity === "caution");
  for (const warning of cautions) {
    const count = (warnings: ReportWarning[]) => warnings.filter(w => w.severity === "caution" && w.code === warning.code && w.effect === warning.effect && matches(w)).length;
    const resolved = cautions.filter(w => w.code === warning.code && w.effect === warning.effect).length;
    if (count(after) > count(before) - resolved) throw new Error(`書き直した後も対象の注意が残っています: ${warning.code} ${warning.where}`);
  }
}

/** Keep a candidate on a disposable copy until all gates pass. The caller owns work and removes it. */
export function stageTier3Rewrites(input: string, work: string, root: string, opts: ConvertOptions) {
  const manifest = record(JSON.parse(readBundleFile(root, ["rewrites.json"], 16 * 1024 * 1024).toString("utf8")));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.rewrites)) throw new Error("rewrites.json の形式が不正です（schemaVersion: 1）");
  const rewrites: Tier3Result[] = [];
  const ids = new Map<unknown, number>();
  for (const raw of manifest.rewrites) {
    const { id } = record(raw);
    ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  const adopted = new Set<string>();
  let bedrock: BedrockRewrite[] = [];
  let source = input;
  let before: ReportWarning[] | undefined;
  for (const [index, raw] of manifest.rewrites.entries()) {
    const entry = record(raw);
    const { id, status, summary, differences, verification } = entry;
    const target = targetOf(entry.target);
    const result: Tier3Result = {
      id: string(id) ? id : `#${index + 1}`, target, status: "unsupported", reason: "",
      ...(string(summary) && { summary }), differences: strings(differences) ? differences : [], verification: verification ?? null,
    };
    let candidate: string | undefined;
    try {
      if (!string(id) || ids.get(id) !== 1 || !target || !strings(differences)) throw new Error("ID、対象、または Java との差の記録が不正です");
      if (status === "unsupported") {
        if (!string(entry.reason) || !Array.isArray(entry.files) || entry.files.length) throw new Error("未対応の項目には理由と空の files が必要です");
        result.reason = entry.reason;
        continue;
      }
      if (status !== "adopted") throw new Error("書き直しの status が不正です");
      if (!verified(verification, target)) throw new Error("検証の記録がないか、採用条件を満たしていません");
      const patch = targetPatch(source, root, opts, target, entry);
      if (patch.digest !== verification.sha256) throw new Error("検証の記録と書き直しのハッシュが一致しません");
      if (patch.keys.some(key => adopted.has(key))) throw new Error("すでに採用した書き直しと対象が重なります");
      const refs = Array.isArray(entry.warnings) ? entry.warnings.map(record) : [];
      if (!refs.length || refs.some(ref => !string(ref.code) || !string(ref.where))) throw new Error("対象の警告コードと場所が必要です");
      before ??= targetWarnings(source, { ...opts, bedrockRewrites: bedrock });
      const listed = new Set<ReportWarning>();
      for (const ref of refs) {
        const found = before.filter(w => patch.matches(w) && w.code === ref.code && w.where === ref.where);
        if (!found.length) throw new Error("対象の要対応・注意の警告が元の変換にありません");
        // One summon can have several warnings of one code. Those that only change the looks may stay.
        const changing = found.filter(w => !w.effect);
        for (const warning of changing.length ? changing : found) listed.add(warning);
      }
      if (patch.removed?.some(site => ![...listed].some(w => w.severity === "action" && site(w.where)))) throw new Error("無効化する定義ごとに、解消する要対応の警告が必要です");
      candidate = mkdtempSync(join(work, "rewrite-"));
      const copy = join(candidate, "java");
      copyWorldTree(source, copy);
      patch.apply(copy);
      const implementations = [...bedrock, ...(patch.bedrock ?? []).map(part => ({ id, ...part }))];
      const after = targetWarnings(copy, { ...opts, bedrockRewrites: implementations });
      checkActions(before, after, patch.matches);
      checkCautions(listed, before, after, patch.matches);
      if (source !== input) rmSync(dirname(source), { recursive: true, force: true });
      source = copy;
      candidate = undefined;
      before = after;
      bedrock = implementations;
      for (const key of patch.keys) adopted.add(key);
      result.status = "adopted";
      result.reason = "検証記録とハッシュが一致し、対象の警告が解消しました";
    } catch (error) {
      result.reason = error instanceof Error ? error.message : String(error);
    } finally {
      if (candidate !== undefined) rmSync(candidate, { recursive: true, force: true });
      rewrites.push(result);
    }
  }
  return { source, rewrites, bedrock };
}
