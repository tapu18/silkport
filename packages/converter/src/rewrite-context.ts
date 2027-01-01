// Tier3 で書き直す1件（関数かチェーン）の文脈を取り出す（#977、docs/design/tier3-rewrites.md）。
// 対象の本文・IR・診断と、呼び出し関係、同じ状態に触れるほかの行だけを返し、ワールド全体の本文は出さない。
import { homedir, tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { lstatSync, readFileSync } from "node:fs";
import {
  child, commandBlocksInChunk, deserializeCommandIR, loadDatapacks, normalizeCommandIR, prepareClickText, RuntimeState, toCommandIR,
  type CommandBlockInfo, type CommandIR, type MappingTables, type NbtCompound, type NbtTag, type ParsedNode, type RewriteContext,
} from "@je2be/core";
import { anyState, anyTag, anyTeam, sameState, stateAccesses, tagNames, textReads } from "./chain-hazards.ts";
import { DEFAULT_CHUNKER_FORMAT } from "./bedrock-target.ts";
import { terrainCommandMappings } from "./chunker-block-mappings.ts";
import { groupCommandChains, type ChainDecision, type ChainGroup } from "./command-chains.ts";
import { worldRewriteContext } from "./command-rewrite.ts";
import { analyzeWorldConversion, type ConvertOptions } from "./convert.ts";
import { collectWarnings, type ReportWarning } from "./convert-report.ts";
import { reportSite } from "./convert-report/text.ts";
import { newCollection } from "./datapack-collection.ts";
import { applyOverlays, readPackMetadata } from "./datapack-metadata.ts";
import { collectDatapacks } from "./datapacks.ts";
import { missingGrammarGuidance } from "./grammar-guidance.ts";
import { loadJavaGrammars } from "./java-grammars.ts";
import { JavaWorld } from "./java-world.ts";
import { localPathRemover } from "./local-paths.ts";
import { readFunctionLines } from "./mcfunction-lines.ts";
import { signClicksInChunk } from "./sign-clicks.ts";
import { readJavaValidationContext } from "./validation-context.ts";
import { assertPlainWorldTree } from "./world-copy.ts";
import { readDatapackDirectory, readDatapackZip } from "./zip.ts";

type Position = [number, number, number];
type MacroArgument = NonNullable<CommandIR["macro"]>["arguments"][number];
export type ContextTarget = { kind: "function"; id: string } | { kind: "chain"; dimension: string; head: Position };

/** 1行のコマンドの場所 */
export interface ContextSite {
  kind: "function" | "command_block" | "sign" | "minecart";
  function?: string;
  pack?: string;
  path?: string;
  line?: number;
  dimension?: string;
  pos?: Position;
  /** コマンドブロックを動かすチェーンの先頭。合流なら複数 */
  heads?: Position[];
  command: string;
}
type CallKind = "function" | "condition" | "schedule" | "advancement" | "click";
type Call = { kind: CallKind; id: string; tag: boolean };
type Access = { state: string; write: boolean; holder?: string };
/** マクロの値で名前が決まる状態・関数。pattern は、なり得る名前（決められなければ undefined） */
type Unknown = { kind: string; pattern?: RegExp };
type LineReading = { accesses: Access[]; calls: Call[]; unknown: Unknown[]; /** 対象の選択や NBT の全体がマクロの値 */ whole: boolean };
type Line = LineReading & { site: ContextSite; ir: CommandIR | undefined };

export interface ContextLine {
  line?: number;
  pos?: Position;
  block?: Pick<CommandBlockInfo, "kind" | "facing" | "conditional" | "auto">;
  command: string;
  /** 今の版に正規化した中間表現。文字の位置は省く。読めない行は null */
  ir: unknown;
  diagnostics: Pick<ReportWarning, "code" | "severity" | "message" | "remedy" | "detail">[];
}
export interface ContextState {
  state: string;
  /** 対象が触れる行（関数は行番号、チェーンは座標）と、読み書きの別 */
  target: { at: number | string; access: "read" | "write"; holder?: string }[];
  /** 対象のほかに、同じ状態に触れる行 */
  others: (ContextSite & { access: "read" | "write" | "read/write"; holder?: string; /** `team *` のように、名前を1つに決められない読み書き */ state?: string })[];
  /** ワールドに保存済みの、この状態を持つもの（スコアの保持者、タグの付いたエンティティ、チームの所属、storage）の数 */
  saved?: number;
}
export interface UncountedReason { reason: string; total: number; sites: (ContextSite | { pack: string; path?: string })[] }
export interface RewriteContextReport {
  schemaVersion: 1;
  target: ContextTarget & { pack?: string; path?: string; chain?: ChainDecision };
  /** 関数のファイルの本文そのまま。チェーンでは lines の command が本文 */
  body?: string;
  lines: ContextLine[];
  /** 行に結び付かない、対象の診断 */
  diagnostics: ReportWarning[];
  callers: Record<string, unknown>[];
  callees: Record<string, unknown>[];
  /** 呼び出し先からさらにたどれる関数。直すときは、それぞれを対象にして文脈を取り直す */
  reachable: string[];
  states: ContextState[];
  /** 依存を数え切れない理由と、その箇所 */
  uncounted: UncountedReason[];
  /** いつも数えないもの */
  limits: string[];
}

const limits = [
  "ブロック・エンティティそのものを介した依存（置いたブロックを別の行が調べる、別の行が消す・動かすなど）は数えない。IR の座標とセレクタを見て確かめる",
  "ゲームルール・時刻・天候・エフェクト・属性などの状態は数えない",
  "レッドストーンやプレイヤーの操作による起動と、保存済みの schedule の予約は、呼び出し元に含めない",
  "states は対象の行だけのもの。呼び出し先の関数が触れる状態は、その関数を対象にして取り直す",
];
const siteLimit = 50;

// ---- 1行の読み書きと呼び出し ----

/** `return run` をたどった、行の中の命令 */
function* levels(ir: CommandIR): Generator<CommandIR> {
  for (let level: CommandIR | undefined = ir; level; level = level.command?.run) yield level;
}
const nodesOf = (ir: CommandIR): ParsedNode[] => [...ir.context.flatMap(step => step.nodes), ...(ir.command?.nodes ?? [])];
const wordAt = (nodes: readonly ParsedNode[], name: string): string | undefined => {
  const value = nodes.find(node => node.kind === "argument" && node.name === name)?.value;
  return value && (value.kind === "word" || value.kind === "string" || value.kind === "name") ? value.value : undefined;
};

/** 召喚する NBT が付けるタグとチーム。乗っているものを含む */
function summonedStates(tag: NbtTag, add: (state: string, write: boolean) => void): void {
  if (tag.type !== "compound") return;
  const tags = tag.value.get("Tags"), team = child(tag, "Team"), passengers = child(tag, "Passengers");
  if (tags) for (const name of tagNames(tags) ?? []) add(`tag ${name}`, true);
  if (team?.type === "string" && team.value) add(`team ${team.value}`, true);
  if (passengers?.type === "list") for (const passenger of passengers.value) summonedStates(passenger, add);
}

/** テキストの selector 成分 */
function* textSelectors(tag: NbtTag): Generator<string> {
  if (tag.type === "list") for (const part of tag.value) yield* textSelectors(part);
  if (tag.type !== "compound") return;
  const selector = child(tag, "selector");
  if (selector?.type === "string") yield selector.value;
  for (const part of tag.value.values()) yield* textSelectors(part);
}

/**
 * 1行の読み書きと呼び出し。`stateAccesses` に、チェーンの振り分けが数えないもの（召喚の `Tags`・`Team`、表示する文、
 * `trigger`、`function … with storage`、クリックの命令、`schedule`）を足す（振り分けの側は #2058）。
 */
function readCommand(ir: CommandIR, state: RuntimeState, parser: RewriteContext["parser"] | undefined): { accesses: Access[]; calls: Call[] } {
  const accesses: Access[] = [], calls: Call[] = [];
  const add = (name: string, write: boolean, holder?: string) => { accesses.push({ state: name, write, ...(holder === undefined ? {} : { holder }) }); };
  const all = [...levels(ir)];
  const conditions = new Set(all.flatMap(level => level.context.filter(step => step.nodes[0]?.name === "function").map(step => step.nodes[1]?.value)
    .flatMap(value => value?.kind === "resource" ? [`${value.tag} ${value.id}`] : [])));
  const direct = new Set(all.flatMap(({ command }) => {
    const value = command?.name === "function" ? command.nodes[0]?.value : undefined;
    return value?.kind === "resource" ? [`${value.tag} ${value.id}`] : [];
  }));
  stateAccesses(ir, add, (id, tag) => {
    const key = `${tag} ${id}`;
    calls.push({ kind: direct.has(key) ? "function" : conditions.has(key) ? "condition" : "advancement", id, tag });
  }, state.advancements, state.predicates, state.lootTables);
  for (const level of all) {
    const { command } = level;
    for (const { value } of nodesOf(level)) {
      if (value?.kind !== "text") continue;
      textReads(value.value, add);
      for (const selector of textSelectors(value.value)) {
        const parsed = parser?.parse(`execute if entity ${selector}`);
        if (parsed?.ok) stateAccesses(toCommandIR(selector, parsed.nodes), add, () => {});
      }
      for (const choice of value.clicks?.choices ?? []) {
        const decoded = deserializeCommandIR(choice.command);
        if (!decoded.ok) continue;
        const clicked = readCommand(decoded.document.ir, state, parser);
        accesses.push(...clicked.accesses);
        calls.push(...clicked.calls.map(call => ({ ...call, kind: "click" as const })));
      }
    }
    if (!command) continue;
    const { name, nodes } = command;
    if (name === "summon") {
      const nbt = nodes.find(node => node.value?.kind === "nbt")?.value;
      if (nbt?.kind === "nbt") summonedStates(nbt.value, add);
    }
    if (name === "trigger") { const objective = wordAt(nodes, "objective"); if (objective) add(`score ${objective}`, true); }
    if (name === "function") {
      const source = nodes[nodes.findIndex(node => node.kind === "literal" && node.name === "storage") + 1]?.value;
      if (source?.kind === "resource" && nodes.some(node => node.kind === "literal" && node.name === "storage")) add(`storage ${source.id}`, false);
    }
    if (name === "schedule") {
      const target = nodes[0]?.name === "function" ? nodes[1]?.value : undefined;
      if (target?.kind === "resource") calls.push({ kind: "schedule", id: target.id, tag: target.tag });
    }
    if (name === "scoreboard") {
      const objective = wordAt(nodes, "objective");
      if (nodes[0]?.name === "players" && nodes[1]?.name === "reset" && !objective && nodes.length > 2) add("score *", true, wordAt(nodes, "targets"));
      if (nodes[0]?.name === "objectives" && ["setdisplay", "modify"].includes(nodes[1]?.name ?? "") && objective) add(`score ${objective}`, false);
    }
  }
  return { accesses, calls };
}

const escape = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** 静的な部分に、名前がひとつの語として書かれているか */
const writesName = (text: string, name: string): boolean => new RegExp(`(?<![A-Za-z0-9_.:/+-])${escape(name)}(?![A-Za-z0-9_.:/+-])`).test(text);
/** 値の全体で対象の選択や NBT を決める引数。中の状態は、値の例からは見えない */
const wholeParsers = new Set(["minecraft:entity", "minecraft:score_holder", "minecraft:nbt_compound_tag", "minecraft:component"]);
const nameParsers: Record<string, string> = {
  score: "minecraft:objective", team: "minecraft:team", tag: "brigadier:string", storage: "minecraft:resource_location", bossbar: "minecraft:resource_location",
  function: "minecraft:function",
};
function namePattern({ parts }: MacroArgument, kind: string): RegExp | undefined {
  // 名前空間を省いた ID は `minecraft:` が付くので、値の側に名前空間があるかを決められない
  if ((kind === "storage" || kind === "bossbar" || kind === "function") && !parts.some(part => typeof part === "string" && part.includes(":"))) return undefined;
  return new RegExp(`^${parts.map(part => typeof part === "string" ? escape(part).replace(/^#/, "") : ".*").join("")}$`, "s");
}

/** マクロの行は、型紙の仮の値から読んだ名前を捨て、静的に書かれた名前だけを読み書きに数える。 */
function readLine(ir: CommandIR, state: RuntimeState, parser?: RewriteContext["parser"]): LineReading {
  const slots = ir.macro?.arguments;
  if (!slots) return { ...readCommand(ir, state, parser), unknown: [], whole: false };
  const starts = new Set(slots.map(slot => slot.start));
  const strip = (nodes: ParsedNode[]): ParsedNode[] => nodes.map(node => {
    if (!starts.has(node.start) || node.kind !== "argument") return node;
    const { value: _, ...rest } = node;
    return rest;
  });
  const stripped = ({ command, ...level }: CommandIR): CommandIR => ({
    ...level, context: level.context.map(step => ({ ...step, nodes: strip(step.nodes) })),
    ...(command && { command: { ...command, nodes: strip(command.nodes), ...(command.run && { run: stripped(command.run) }) } }),
  });
  const known = readCommand(stripped(ir), state, parser), full = readCommand(ir, state, parser);
  const result: LineReading = { ...known, unknown: [], whole: slots.some(({ parser: type, parts }) => wholeParsers.has(type) && parts.every(part => typeof part !== "string" || !part)) };
  const unknown = (kind: string, name: string) => {
    const slot = slots.find(({ parser: type, start, end }) => type === nameParsers[kind] && [name, name.replace(/^minecraft:/, "")].includes(ir.source.slice(start, end).replace(/^#/, "")));
    const pattern = slot && namePattern(slot, kind);
    result.unknown.push({ kind, ...(pattern && { pattern }) });
  };
  const fixed = (name: string) => slots.some(({ parts }) => parts.some(part => typeof part === "string" && writesName(part, name)));
  for (const access of full.accesses) {
    if (known.accesses.some(other => other.state === access.state && other.write === access.write)) continue;
    const [kind, name] = splitState(access.state);
    if (name === "" || name === "*" || fixed(name)) result.accesses.push({ state: access.state, write: access.write });
    else unknown(kind, name);
  }
  for (const call of full.calls) {
    if (known.calls.some(other => other.id === call.id && other.tag === call.tag)) continue;
    if (fixed(call.id)) result.calls.push(call);
    else unknown("function", call.id);
  }
  return result;
}
function splitState(state: string): [kind: string, name: string] {
  const space = state.indexOf(" ");
  return space < 0 ? [state, ""] : [state.slice(0, space), state.slice(space + 1)];
}

/** 型紙の仮の値を `$(名前)` に戻した行 */
function rawSource(ir: CommandIR): string {
  if (!ir.macro) return ir.source;
  let source = "$", cursor = 0;
  for (const { start, end, parts } of [...ir.macro.arguments].sort((a, b) => a.start - b.start)) {
    source += ir.source.slice(cursor, start) + parts.map(part => typeof part === "string" ? part : `$(${part.key})`).join("");
    cursor = end;
  }
  return source + ir.source.slice(cursor);
}

/** IR を JSON にする。本文と重なる文字の位置と原文を省く。 */
function plainIr(ir: CommandIR): unknown {
  return JSON.parse(JSON.stringify(ir, (key, value: unknown) => {
    if (key === "start" || key === "end" || key === "source") return undefined;
    if (typeof value === "bigint") return value.toString();
    if (value instanceof Map) return Object.fromEntries(value);
    if (ArrayBuffer.isView(value)) return Array.from(value as unknown as Iterable<number | bigint>, String);
    return value;
  }));
}

// ---- ワールドの読み込み ----

type PackFile = { pack: string; path: string; text: string };
/** ワールドの版が使う関数のファイルと、ほかの JSON。同じ ID は上のパックのものを残す。 */
function readPackFiles(world: string): { functions: Map<string, PackFile>; json: PackFile[] } {
  const { datapacks, dataVersion } = readJavaValidationContext(world);
  const grammars = loadJavaGrammars();
  const directory = grammars.find(grammar => grammar.dataVersion === dataVersion)?.source.functionDirectory;
  const functions = new Map<string, PackFile>(), json = new Map<string, PackFile>();
  for (const path of datapacks) {
    const pack = basename(path);
    const entries = lstatSync(path).isDirectory() ? readDatapackDirectory(path) : readDatapackZip(path);
    applyOverlays(pack, readPackMetadata(entries), entries, grammars, dataVersion, newCollection());
    for (const [key, bytes] of entries) {
      const [, namespace, used, name] = /^data\/([^/]+)\/(functions?)\/(.*)\.mcfunction$/.exec(key) ?? [];
      if (used !== undefined) { if (!directory || used === directory) functions.set(`${namespace}:${name}`, { pack, path: key, text: bytes.toString("utf8") }); }
      else if (/^data\/.*\.json$/.test(key) && !/^data\/[^/]+\/tags\/functions?\//.test(key)) json.set(key, { pack, path: key, text: bytes.toString("utf8") });
    }
  }
  return { functions, json: [...json.values()] };
}

function* withPassengers(entity: NbtCompound): Generator<NbtCompound> {
  yield entity;
  const passengers = child(entity, "Passengers");
  if (passengers?.type === "list") for (const passenger of passengers.value) if (passenger.type === "compound") yield* withPassengers(passenger);
}

/** ワールドのコマンド（関数・コマンドブロック・看板・コマンドブロック付きトロッコ）と、保存済みのタグの数 */
function readWorldLines(source: JavaWorld, state: RuntimeState, files: ReadonlyMap<string, PackFile>, ctx: RewriteContext) {
  const version = ctx.sourceVersion!, dataVersion = source.dataVersion();
  const parse = (command: string): CommandIR | undefined => {
    const parsed = ctx.parser.parse(command);
    if (!parsed.ok) return undefined;
    const ir = toCommandIR(command, parsed.nodes), normalized = normalizeCommandIR(ir, version, ctx.blockDefaults);
    if (!normalized.ok) return ir;
    prepareClickText(normalized.ir, ctx);
    return normalized.ir;
  };
  const line = (site: ContextSite, ir: CommandIR | undefined): Line =>
    ({ site, ir, ...(ir ? readLine(ir, state, ctx.parser) : { accesses: [], calls: [], unknown: [], whole: false }) });
  const functionLines = new Map<string, Line[]>();
  for (const id of state.functions.keys()) {
    const stored = state.functions.read(id), file = files.get(id);
    if (!stored?.ok) continue;
    functionLines.set(id, stored.lines.map((ir, index) => {
      const site: ContextSite = { kind: "function", function: id, ...(file && { pack: file.pack, path: file.path }), line: stored.numbers?.[index] ?? index + 1, command: rawSource(ir) };
      // 今の版にできない行（unconvertedLine）も Java は動かすので、元の版の構文から読み書きを数える
      return line(site, unconverted(ir) ? parse(ir.source) ?? ir : ir);
    }));
  }
  const blocks: CommandBlockInfo[] = [], blockLines = new Map<string, Line>(), others: Line[] = [], taggedEntities = new Map<string, number>();
  for (const dimension of source.dimensions()) {
    for (const chunk of source.chunks(dimension)) {
      blocks.push(...commandBlocksInChunk(chunk, dimension, ctx.blockDefaults));
      for (const [at, { front, back }] of signClicksInChunk(chunk, dimension, ctx, dataVersion, ctx.blockDefaults).table) {
        const pos = at.split(" ").slice(1).map(Number) as Position;
        for (const { command } of [...front, ...back]) {
          const decoded = deserializeCommandIR(command);
          if (decoded.ok) others.push(line({ kind: "sign", dimension, pos, command: decoded.document.ir.source }, decoded.document.ir));
        }
      }
    }
    for (const root of source.entities(dimension)) for (const entity of withPassengers(root)) {
      const tags = child(entity, "Tags"), id = child(entity, "id"), command = child(entity, "Command"), at = child(entity, "Pos");
      for (const name of tags && tagNames(tags) || []) taggedEntities.set(name, (taggedEntities.get(name) ?? 0) + 1);
      if (id?.value !== "minecraft:command_block_minecart" || command?.type !== "string" || !command.value.trim()) continue;
      const pos = at?.type === "list" ? at.value.map(axis => Math.floor(Number(axis.value))) as Position : undefined;
      others.push(line({ kind: "minecart", dimension, ...(pos && { pos }), command: command.value }, parse(command.value.trim().replace(/^\//, ""))));
    }
  }
  const groups = groupCommandChains(blocks), heads = new Map<CommandBlockInfo, Position[]>();
  for (const { blocks: members } of groups) for (const block of members) heads.set(block, [...(heads.get(block) ?? []), members[0].pos]);
  for (const block of blocks) {
    const { dimension, pos, command } = block, text = command.trim().replace(/^\//, "");
    blockLines.set(reportSite(dimension, pos), line({ kind: "command_block", dimension, pos, heads: heads.get(block) ?? [], command }, text ? parse(text) : undefined));
  }
  return { functionLines, groups, blockLines, others, taggedEntities, line, parse };
}
const unconverted = (ir: CommandIR): boolean => [...levels(ir)].some(level => level.context[0]?.kind === "unconverted");

// ---- 組み立て ----

const accessName = (accesses: readonly Access[]): "read" | "write" | "read/write" =>
  accesses.every(access => access.write) ? "write" : accesses.some(access => access.write) ? "read/write" : "read";
const holdersMeet = (a: Access, b: Access): boolean => a.holder === undefined || b.holder === undefined || a.holder === b.holder;

class Uncounted {
  readonly #reasons = new Map<string, UncountedReason>();
  add(reason: string, site: UncountedReason["sites"][number]): void {
    let entry = this.#reasons.get(reason);
    if (!entry) this.#reasons.set(reason, entry = { reason, total: 0, sites: [] });
    entry.total++;
    if (entry.sites.length < siteLimit) entry.sites.push(site);
  }
  list(): UncountedReason[] { return [...this.#reasons.values()]; }
}

/** 対象1件の文脈。ワールドは変えない。 */
export function collectRewriteContext(world: string, target: ContextTarget, opts: ConvertOptions): RewriteContextReport {
  if (!opts.rewrite) throw new Error("コマンドの文法と対応表が必要です");
  assertPlainWorldTree(world);
  const source = new JavaWorld(world), dataVersion = source.dataVersion();
  const tables = JSON.parse(readFileSync(opts.rewrite.mappingsJson, "utf8")) as MappingTables;
  const mappings = terrainCommandMappings(tables, opts.chunkerJar, opts.format ?? DEFAULT_CHUNKER_FORMAT);
  const ctx = worldRewriteContext(opts.rewrite, dataVersion, mappings)?.ctx;
  if (!ctx) throw new Error(missingGrammarGuidance({ dataVersion }));
  const { packs, registryTags, damageTypes, functionSites, report: { diagnostics: packDiagnostics } } =
    collectDatapacks(world, { mappings, blocksJson: opts.rewrite.blocksJson, ...(opts.rewrite.overrides && { overrides: opts.rewrite.overrides }) });
  const state = new RuntimeState();
  loadDatapacks(state, { schemaVersion: 1, packs, ...(registryTags && { registryTags }), ...(damageTypes && { damageTypes }) });
  const files = readPackFiles(world);
  const read = readWorldLines(source, state, files.functions, ctx);

  const file = target.kind === "function" ? files.functions.get(target.id) : undefined;
  if (target.kind === "function" && !file) throw new Error(`関数がありません: ${target.id}`);
  const group = target.kind === "chain" ? chainAt(read.groups, target) : undefined;
  const loaded = target.kind === "function" && functionSites.get(target.id)?.pack === file!.pack;
  const own = target.kind === "function"
    ? loaded ? read.functionLines.get(target.id) ?? [] : unloadedLines(target.id, file!, read)
    : group!.blocks.map(block => read.blockLines.get(reportSite(block.dimension, block.pos))!);
  const ownLines = new Set(own);
  const rest = [...[...read.functionLines].flatMap(([id, lines]) => target.kind === "function" && id === target.id ? [] : lines), ...read.blockLines.values(), ...read.others]
    .filter(line => !ownLines.has(line));
  const uncounted = new Uncounted();

  // 診断は変換と同じ解析から取る
  const analysis = analyzeWorldConversion(world, opts);
  const withoutPaths = localPathRemover([world, resolve(world), dirname(resolve(world)), dirname(resolve(opts.rewrite.mappingsJson)), homedir(), tmpdir()]);
  const warnings = withoutPaths(collectWarnings(analysis));
  const { onLine, whole: diagnostics } = targetWarnings(warnings, target, file, group);
  const chain = target.kind === "chain" ? analysis.commands?.chains.find(({ head }) => reportSite(head.dimension, head.pos) === reportSite(target.dimension, target.head)) : undefined;

  if (target.kind === "function" && !loaded) uncounted.add("この関数は Java が読める形として読み込めていない。Java の文法で読めない行があれば、関数全体が Java でも動かない", { pack: file!.pack, path: file!.path });
  for (const { pack, path, reason } of packDiagnostics) if (path === "pack.mcmeta" || path === "") uncounted.add(`読み込めない、または一部だけ読んだパックがある: ${reason}`, { pack, ...(path && { path }) });
  for (const { site, ir, unknown, whole } of own) {
    if (!site.command.trim()) continue;
    if (!ir) uncounted.add("対象の行を Java の文法で解析できない", site);
    else if (opaqueMacro(ir)) uncounted.add("対象のマクロの行の形を決められず、読み書きと呼び出しを数えられない", site);
    else if (unknown.length || whole) uncounted.add("対象の行で、状態・関数の名前や選ぶ対象がマクロの値で決まる", site);
  }

  const states = collectStates(own, rest, target, source, read.taggedEntities, uncounted);
  return {
    schemaVersion: 1,
    target: { ...target, ...(file && { pack: file.pack, path: file.path }), ...(chain && { chain: withoutPaths(chain) }) },
    ...(file && { body: file.text }),
    lines: own.map((line, index) => ({
      ...(line.site.line === undefined ? {} : { line: line.site.line }),
      ...(group && { pos: group.blocks[index]!.pos, block: (({ kind, facing, conditional, auto }) => ({ kind, facing, conditional, auto }))(group.blocks[index]!) }),
      command: line.site.command, ir: line.ir ? plainIr(line.ir) : null,
      diagnostics: (onLine.get(group ? group.blocks[index]!.pos.join() : String(line.site.line)) ?? []).map(({ code, severity, message, remedy, detail }) =>
        ({ code, severity, message, remedy, ...(detail === undefined ? {} : { detail }) })),
    })),
    diagnostics: [...diagnostics, ...unplaced(onLine, own, group)],
    callers: target.kind === "function" ? callersOf(target.id, rest, own, state, files.json, uncounted) : [],
    ...calleesOf(own, state, files.functions, read.functionLines),
    states, uncounted: uncounted.list(), limits,
  };
}

function chainAt(groups: readonly ChainGroup[], { dimension, head }: Extract<ContextTarget, { kind: "chain" }>): ChainGroup {
  const at = head.join();
  const found = groups.find(({ blocks: [first] }) => first.dimension === dimension && first.pos.join() === at);
  if (found) return found;
  const through = groups.filter(({ blocks }) => blocks.some(block => block.dimension === dimension && block.pos.join() === at));
  throw new Error(through.length
    ? `${reportSite(dimension, head)} はチェーンの途中です。先頭を指定してください: ${through.map(({ blocks: [first] }) => first.pos.join(" ")).join("、")}`
    : `コマンドブロックがありません: ${reportSite(dimension, head)}`);
}

/** Java が読み込まない関数の行。読める行だけ IR にする。 */
function unloadedLines(id: string, { pack, path, text }: PackFile, { line, parse }: Pick<ReturnType<typeof readWorldLines>, "line" | "parse">): Line[] {
  const source = readFunctionLines(text);
  return (source.ok ? source.lines : []).filter(({ text }) => text && !text.startsWith("#"))
    .map(({ text, line: number }) => line({ kind: "function", function: id, pack, path, line: number, command: text }, parse(text)));
}

/** 形を決められず、原文だけを残したマクロの行 */
const opaqueMacro = (ir: CommandIR): boolean => !ir.macro && !ir.command && !ir.context.length && ir.source.startsWith("$");

/** 対象の警告を、行（関数は行番号、チェーンは座標）ごとと、全体に分ける。 */
function targetWarnings(warnings: readonly ReportWarning[], target: ContextTarget, file: PackFile | undefined, group: ChainGroup | undefined) {
  const onLine = new Map<string, ReportWarning[]>(), whole: ReportWarning[] = [];
  const place = (key: string, warning: ReportWarning) => { const list = onLine.get(key); if (list) list.push(warning); else onLine.set(key, [warning]); };
  const sites = group?.blocks.map(block => [block.pos.join(), reportSite(block.dimension, block.pos)] as const) ?? [];
  for (const warning of warnings) {
    const { where } = warning;
    if (file && target.kind === "function") {
      const at = `${file.pack} ${file.path}`;
      if (where.startsWith(at)) {
        const number = /^:(\d+)/.exec(where.slice(at.length))?.[1];
        if (number) place(number, warning); else whole.push(warning);
      } else if (new RegExp(`関数 ${escape(target.id)}(?![A-Za-z0-9_./-])`).test(where)) whole.push(warning);
      continue;
    }
    const exact = sites.find(([, site]) => where === site || where.endsWith(`（該当: ${site}）`));
    if (exact) place(exact[0], warning);
    else if (sites.some(([, site]) => where.includes(site))) whole.push(warning);
  }
  return { onLine, whole };
}
/** 本文の行に当たらない行番号の警告も落とさない。 */
function unplaced(onLine: ReadonlyMap<string, ReportWarning[]>, own: readonly Line[], group: ChainGroup | undefined): ReportWarning[] {
  const lines = new Set(group ? group.blocks.map(block => block.pos.join()) : own.map(line => String(line.site.line)));
  return [...onLine].flatMap(([key, warnings]) => lines.has(key) ? [] : warnings);
}

function callersOf(id: string, rest: readonly Line[], own: readonly Line[], state: RuntimeState, json: readonly PackFile[], uncounted: Uncounted): Record<string, unknown>[] {
  const callers: Record<string, unknown>[] = [];
  const tags = new Set([...state.functionTags].flatMap(([tag, members]) => members.includes(id) ? [tag] : []));
  for (const tag of tags) callers.push({ kind: "function_tag", tag: `#${tag}`, ...(tag === "minecraft:tick" ? { runs: "毎 tick" } : tag === "minecraft:load" ? { runs: "読み込み時" } : {}) });
  for (const [advancement, { reward, criteria }] of state.advancements.definitions) if (reward === id) callers.push({ kind: "advancement", advancement, criteria });
  for (const line of [...own, ...rest]) {
    const calls = line.calls.filter(call => call.tag ? tags.has(call.id) : call.id === id);
    for (const { kind, tag, id: called } of calls) callers.push({ via: kind, ...(tag && { tag: `#${called}` }), ...line.site });
    if (calls.length) continue;
    if (line.unknown.some(({ kind, pattern }) => kind === "function" && (!pattern || pattern.test(id) || [...tags].some(tag => pattern.test(tag))))) uncounted.add("呼ぶ関数がマクロの値で決まり、対象を呼び得る", line.site);
    else if (writesName(line.site.command, id)) callers.push({ via: "mention", ...line.site });
  }
  // 進捗の報酬は上で数えた。ほかの定義（エンチャントの run_function、ダイアログなど）は、ID が書かれていることだけを示す
  const named = JSON.stringify(id);
  for (const { pack, path, text } of json) if (text.includes(named) && !/^data\/[^/]+\/advancements?\//.test(path)) callers.push({ kind: "definition", via: "mention", pack, path });
  return callers;
}

function calleesOf(own: readonly Line[], state: RuntimeState, files: ReadonlyMap<string, PackFile>, functionLines: ReadonlyMap<string, readonly Line[]>): Pick<RewriteContextReport, "callees" | "reachable"> {
  const targets = ({ id, tag }: Call): string[] => tag ? state.functionTags.get(id) ?? [] : [id];
  const callees: Record<string, unknown>[] = [], direct = new Set<string>();
  for (const { site, calls } of own) for (const call of calls) for (const id of targets(call).length ? targets(call) : [undefined]) {
    const file = id === undefined ? undefined : files.get(id);
    if (id !== undefined) direct.add(id);
    callees.push({ via: call.kind, ...(id !== undefined && { function: id }), ...(call.tag && { tag: `#${call.id}` }), at: site.line ?? site.pos?.join(" "),
      ...(file && { pack: file.pack, path: file.path }), loaded: id !== undefined && state.functions.has(id) });
  }
  const seen = new Set(direct);
  for (const id of seen) for (const { calls } of functionLines.get(id) ?? []) for (const call of calls) for (const next of targets(call)) seen.add(next);
  return { callees, reachable: [...seen].filter(id => !direct.has(id)) };
}

function collectStates(own: readonly Line[], rest: readonly Line[], target: ContextTarget, source: JavaWorld, taggedEntities: ReadonlyMap<string, number>, uncounted: Uncounted): ContextState[] {
  const touched = new Map<string, { at: number | string; access: Access }[]>();
  for (const { site, accesses } of own) for (const access of accesses) {
    const at = site.line ?? site.pos!.join(" "), list = touched.get(access.state) ?? [];
    touched.set(access.state, list);
    if (!list.some(other => other.at === at && other.access.write === access.write && other.access.holder === access.holder)) list.push({ at, access });
  }
  const scores = source.scoreboard(), members = source.teamMembers(), storage = source.storage(() => {});
  const states = [...touched].sort(([a], [b]) => a.localeCompare(b)).map(([state, uses]): ContextState => {
    const [kind, name] = splitState(state), others: ContextState["others"] = [];
    // 所持品と、すべてのタグに当たる読み書きは、相手を絞れない。一覧にせず数だけを示す
    const broad = state === "items" || state === anyTag || state === anyState;
    for (const line of rest) {
      const shared = line.accesses.filter(access => sameState(access.state, state) && uses.some(use => holdersMeet(use.access, access)));
      if (!shared.length) continue;
      const named = shared.filter(access => access.state !== anyTag);
      if (broad) uncounted.add(`${state === "items" ? "所持品・容器の中身は品と持ち主を区別しない" : "対象がどのタグに触れるかを決められない"}ため、states の others に入れない`, line.site);
      else if (!named.length) {
        uncounted.add("エンティティの NBT 全体やどれか決められないタグを読み書きし、対象のタグに当たり得る", line.site);
      } else {
        const exact = named.some(access => access.state === state), [{ holder }] = named as [Access];
        others.push({ ...line.site, access: accessName(named), ...(holder !== undefined && named.every(access => access.holder === holder) && { holder }), ...(!exact && { state: named[0]!.state }) });
      }
    }
    const saved = kind === "score" ? scores.find(({ objective }) => objective === name)?.scores.filter(({ participant }) => uses.some(({ access }) => access.holder === undefined || access.holder === participant)).length
      : kind === "team" ? state === anyTeam ? members.length : members.filter(([, team]) => team === name).length
      : kind === "tag" && !broad ? taggedEntities.get(name) : kind === "storage" ? Number(storage.has(name)) : undefined;
    return { state, target: uses.map(({ at, access }) => ({ at, access: access.write ? "write" : "read", ...(access.holder === undefined ? {} : { holder: access.holder }) })), others, ...(saved ? { saved } : {}) };
  });
  const names = [...touched.keys()].map(splitState);
  for (const line of rest) {
    if (line.ir && opaqueMacro(line.ir)) {
      if (names.some(([kind]) => mayTouch(kind, line.site.command))) uncounted.add("マクロの行の形を決められず、対象と同じ状態に触れ得る", line.site);
    } else if (line.unknown.some(({ kind, pattern }) => names.some(([other, name]) => kind === other && (!pattern || name === "*" || pattern.test(name))))) {
      uncounted.add("状態の名前がマクロの値で決まり、対象と同じ状態に触れ得る", line.site);
    } else if (line.whole && names.some(([kind]) => kind === "score" || kind === "tag" || kind === "team")) {
      uncounted.add("選ぶ対象や NBT の全体がマクロの値で、対象と同じ状態に触れ得る", line.site);
    }
  }
  return states;
}

/** 形を決められない行が、この種類の状態に触れる語を含むか */
const stateWords: Record<string, RegExp> = { score: /scor|trigger/, tag: /tag/i, team: /team/i, storage: /storage/, bossbar: /bossbar/, items: /give|item|clear|loot|data/i, advancement: /advancement/ };
const mayTouch = (kind: string, command: string): boolean => /\$\(/.test(command) && (stateWords[kind]?.test(command) ?? true);
