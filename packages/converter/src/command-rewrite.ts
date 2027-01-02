import { assessEntityNbt } from "@je2be/core";
import type { LecternStructures } from "./lectern-structures.ts";
import { heldMobChain, movesStoppedMob, movedHeldMob, worldStopsMobs } from "./held-moves.ts";
import { clearsGlowing, glowingClearChain, keptGlowing, worldGlows } from "./glowing-clears.ts";
import { keptWater, waterChain, writesOverWater } from "./water-writes.ts";
import { losesStandPitch, lostStandPitch, standPitchChain } from "./stand-turns.ts";
import { signClicksInChunk, type SignClickReport } from "./sign-clicks.ts";
import { signTextsInChunk } from "./sign-texts.ts";
import type { TemplateSignClicks, TemplateStructures } from "./template-structures.ts";
import { containerLocksInChunk, type ContainerLockIssue } from "./container-locks.ts";
import { movesFacings, rememberedTypes, savedFacings, testedFacings } from "./remembered-blocks.ts";
import { loadBlocksInChunk, powersLoadBlock, type LoadBlockIssue } from "./load-blocks.ts";
import { savedBlocksInChunk, upgradePotSherds, type SavedBlocks } from "./saved-blocks.ts";
import { stripEmptyingPredicates } from "./item-restore.ts";
import { emptyPlacedItemReport, placedItemsInChunk, type PlacedItemReport, type PlacedItemRestore } from "./placed-items.ts";
// Java ワールドのコマンドブロックのコマンドを BE の書き方に書き換える（#62、docs/design/conversion.md・world-writeback.md）。
// Chunker はコマンド文字列を変えずに運ぶ（docs/findings.md）ため、Chunker に渡す前の Java ワールド（のコピー）を書き換える。
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import {
  blockAt,
  blockEntities,
  child,
  chainLaunchPrefix,
  commandBlocksInChunk,
  CommandParser,
  loadDatapacks,
  lostStateWarnings,
  MappingLookup,
  nbt,
  normalizeCommandIR,
  prepareClickText,
  storedClickProblems,
  rewriteCommand,
  rewriteRegion,
  selectCommandGrammar,
  textFormatFor,
  RuntimeState,
  toCommandIR,
  type CommandBlockInfo,
  type CommandIR,
  type Datapacks,
  type CommandTreeNode,
  type MappingTables,
  type BlockDefaults,
  type ContainerLockTable,
  type DispenserTable,
  containerLockKey,
  deserializeCommandIR,
  executorKinds,
  prepareBlockPlacement,
  setIrTextFormat,
  type LoadBlockTable,
  signClickKey,
  type SignClickTable, type SignTextTable,
  type NbtCompound,
  type ParseOptions,
  type PackTexts, type RecipeTable, type RememberedBlocks, type RewriteContext,
  type RewriteIssue,
  type RewriteResult,
  type ChainOrder,
  type RuntimeChain,
  type TextFormat,
} from "@je2be/core";
import { loadBlockDefaults } from "./block-defaults.ts";
import { fixedJavaDataVersion, fixedJavaVersion, loadGrammarTree, loadJavaGrammars, parseCommandTree } from "./java-grammars.ts";
import { missingGrammarGuidance } from "./grammar-guidance.ts";
import { blocksJsonFor, overriddenGrammarVersion, type GrammarOverrides } from "./world-grammar.ts";
import { BEDROCK_DIMENSIONS, decompress, JavaWorld, REGION_NAME } from "./java-world.ts";
import type { BlockTags } from "./block-tags.ts";
import { NativeKills, type PackFunctions } from "./native-kills.ts";
import { chainStops, compileRuntimeChain, deferredBedrock, deferredMacro, deferredNbt, deferredReads, deferredRepeatOrder, deferredReward, deferredSuccess, deferredTrigger, groupCommandChains, markShared, sharedBlocks, sharedStateReason, type ChainDecision } from "./command-chains.ts";
import { effectOnly, type EffectOnly } from "./effect-only.ts";
import { reportSite } from "./convert-report/text.ts";
import type { References, WorldLine } from "./warning-references.ts";
import { executorDiagnostics, type FunctionSites } from "./executor-lines.ts";
import type { TaggedEntity } from "./stoppable-tags.ts";
import type { Diagnostic } from "./datapacks.ts";
import { inputGroups } from "./input-order.ts";
import { savedRepeatOrder } from "./repeat-order.ts";
import { savedTicksInChunk } from "./saved-ticks.ts";
import type { PendingTick } from "./bedrock-db.ts";
import { commandMappings } from "./chunker-block-mappings.ts";
import { accessesConflict, chainStateAccesses, sameBlock, sameState, chainsReadOutside, comparatorsInChunk, detectChainHazards, successReadBlocks, type ChainHazard, type Comparator, type StateAccess } from "./chain-hazards.ts";

export interface RewriteResources {
  /** 固定サーバー（tools/servers.json）の commands.json */
  commandsJson: string;
  /** データ生成の blocks.json */
  blocksJson: string;
  /** Geyser の対応表（npm run setup:mappings の mappings.json） */
  mappingsJson: string;
  /**
   * 利用者が明示した --commands / --blocks。指定した項目はワールドの版によらず、コマンドブロックとデータパックの両方で使う（#843）。
   * 省略した項目は、固定版なら上の commandsJson・blocksJson、旧版なら生成済みの版別資材を使う。
   */
  overrides?: GrammarOverrides;
}

/** 書き換えに使う文法・対応表を読む。textFormat はワールドの DataVersion から決める */
export function loadRewriteContext(res: RewriteResources, textFormat: TextFormat, mappings = loadRewriteMappings(res)): RewriteContext {
  const tree = parseCommandTree(readFileSync(res.commandsJson, "utf8"));
  return rewriteContext(tree, { textFormat, version: fixedJavaVersion }, mappings, res.blocksJson);
}

function loadRewriteMappings(res: RewriteResources): MappingLookup {
  return commandMappings(JSON.parse(readFileSync(res.mappingsJson, "utf8")) as MappingTables);
}

function rewriteContext(tree: CommandTreeNode, options: ParseOptions, mappings: MappingLookup, blocksJson: string): RewriteContext {
  return { parser: new CommandParser(tree, options), ...(options.version && { sourceVersion: options.version }), mappings, blockDefaults: loadBlockDefaults(blocksJson) };
}

/** ワールドの版の文法で命令を読む文脈。その版の文法がなければ undefined */
export function worldRewriteContext(res: RewriteResources, dataVersion: number | undefined, mappings?: MappingLookup): { ctx: RewriteContext; version: string; textFormat: TextFormat } | undefined {
  const { overrides } = res;
  if (overrides?.commandsJson) {
    const grammar = overriddenGrammarVersion(loadJavaGrammars(), dataVersion, overrides.commandsJson);
    if (!grammar) return undefined;
    const tree = parseCommandTree(readFileSync(overrides.commandsJson, "utf8"));
    return { ctx: rewriteContext(tree, grammar, mappings ?? loadRewriteMappings(res), blocksJsonFor(grammar, res.blocksJson, overrides)), version: grammar.version, textFormat: grammar.textFormat };
  }
  if (dataVersion === fixedJavaDataVersion) {
    const textFormat = textFormatFor(dataVersion);
    return { ctx: loadRewriteContext({ ...res, blocksJson: overrides?.blocksJson ?? res.blocksJson }, textFormat, mappings), version: fixedJavaVersion, textFormat };
  }
  if (dataVersion === undefined) return undefined;
  const selection = selectCommandGrammar(loadJavaGrammars(), { dataVersion });
  if (!selection.ok) return undefined;
  const grammar = selection.grammar;
  return { ctx: rewriteContext(loadGrammarTree(grammar), grammar, mappings ?? loadRewriteMappings(res), blocksJsonFor(grammar, res.blocksJson, overrides)), version: grammar.version, textFormat: grammar.textFormat };
}

/** Read original command blocks with the same defaults used by the converter. */
export function readWorldCommandBlocks(world: JavaWorld, resources: RewriteResources, dimension: string): CommandBlockInfo[] {
  const defaults = worldRewriteContext(resources, world.dataVersion())?.ctx.blockDefaults;
  const blocks: CommandBlockInfo[] = [];
  for (const chunk of world.chunks(dimension)) blocks.push(...commandBlocksInChunk(chunk, dimension, defaults));
  return blocks;
}

export interface CommandBlockRewrite {
  dimension: string;
  pos: [number, number, number];
  /** 元の Java のコマンド */
  java: string;
  status: RewriteResult["status"];
  /** 実際に書き込んだ BE のコマンド。無効化した後続では空文字列。 */
  bedrock?: string;
  issues: RewriteIssue[];
  /** invalid のときの Java の文法の誤り */
  error?: string;
  /** 粒子・音だけを出し、成否を条件付きブロックや比較器も読まない（#1798） */
  effectOnly?: EffectOnly;
  /** 召喚する個体を選ぶ行（#1800） */
  references?: References;
  /** この行の結果を使う行と、この行が呼ぶ関数（#2108） */
  lineReferences?: References;
}

export interface CommandRewriteReport {
  textFormat: TextFormat;
  /** 先に試みた BE コマンド単体への書き換えの集計。最終的な振り分けは chains。 */
  counts: Record<RewriteResult["status"], number>;
  /** ネイティブ書き換えの結果、警告とランタイムへの差し替え */
  commandBlocks: CommandBlockRewrite[];
  chains: ChainDecision[];
  /** docs/design/entry-point.md の静的な警告（#371） */
  hazards: ChainHazard[];
  /** 置かれた看板のクリック命令（#589）。クリックイベントがある看板だけ */
  signs?: SignClickReport[];
  /** 再現できない保存済みの容器の鍵（#1031） */
  containerLocks?: ContainerLockIssue[];
  /** ランタイムで再現できない LOAD ストラクチャーブロックと起動（#1048） */
  loadBlocks?: LoadBlockIssue[];
}

/** The warning of a native write that the runtime does not follow (#1341). */
export const untrackedFacing = "床・天井のボタンとレバーの向きをランタイムが追えない";

const num = (t: ReturnType<typeof child>): number => (t && typeof t.value === "number" ? t.value : NaN);
const key = (dimension: string, pos: number[]) => `${dimension} ${pos.join(",")}`;

/**
 * Java ワールド（ディレクトリ）のコマンドブロックを、その場で書き換える。元のワールドを残したいときはコピーに対して呼ぶ。
 * パックを作らない呼び出しではコマンド単位の書き換えだけを適用する。
 */
const runtimeDimensions = ["minecraft:overworld", "minecraft:the_nether", "minecraft:the_end"];

/**
 * #722: BE runs command blocks launched in the same tick in a varying order, and Java runs the impulse blocks of
 * one input component in neighbor update order. Deferred chains of one input get Java's rank for the runtime queue.
 * A chain that runs before the queue (BE native or immediate runtime) but after a deferred chain in Java, and a
 * deferred chain launched by two inputs, cannot keep Java's order and are reported.
 */
function inputOrders(
  world: JavaWorld,
  groups: ReturnType<typeof groupCommandChains>,
  chains: readonly ChainDecision[],
  defaults: BlockDefaults | undefined,
): { orders: Map<number, { input: string; rank: number }>; hazards: ChainHazard[] } {
  const chunks = new Map<string, NbtCompound | undefined>();
  const at = (dimension: string, [x, y, z]: [number, number, number]) => {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const id = `${dimension} ${cx},${cz}`;
    if (!chunks.has(id)) chunks.set(id, world.chunk(dimension, cx, cz));
    const chunk = chunks.get(id);
    return chunk && blockAt(chunk, x, y, z, defaults);
  };
  const heads = groups.flatMap((group, index) => {
    const [first] = group.blocks;
    return first.kind === "impulse" && !first.auto && !group.reason ? [{ dimension: first.dimension, pos: first.pos, index, command: first.command }] : [];
  });
  const orders = new Map<number, { input: string; rank: number }>();
  const hazards: ChainHazard[] = [];
  const deferred = (index: number) => chains[index]?.status === "runtime" && chains[index]!.deferred === true;
  for (const group of inputGroups(heads, at)) {
    const first = group.heads.findIndex(head => deferred(head.index));
    if (first < 0) continue;
    const input = key(group.dimension, group.input);
    const late = group.heads.slice(first).filter(head => !deferred(head.index));
    const shared = group.heads.filter(head => deferred(head.index) && orders.has(head.index));
    for (const [rank, head] of group.heads.entries()) {
      if (deferred(head.index) && !orders.has(head.index)) orders.set(head.index, { input, rank });
    }
    if (!late.length && !shared.length) continue;
    hazards.push({
      kind: "input_order",
      at: { dimension: group.dimension, pos: group.input },
      related: group.heads.map(head => ({ dimension: head.dimension, pos: head.pos, ...(head.command.trim() ? { command: head.command } : {}) })),
      reason: late.length
        ? "tick の最後に回したチェーンより Java で後に動くチェーンが、BE ではコマンドブロックの実行中に先に動く"
        : "複数の入力部品で起動するチェーンがあり、入力ごとの Java の順を付けられない",
    });
  }
  return { orders, hazards };
}

/**
 * #1135: Java runs the always-active repeaters of a chunk in the order of its saved block ticks, and BE permutes them
 * every tick. Deferred chains get Java's rank for the runtime queue. Immediate and BE native chains keep BE's order,
 * so `deferSharedRepeaters` first defers those that share state.
 */
function repeatOrders(world: JavaWorld, groups: ReturnType<typeof groupCommandChains>, chains: readonly ChainDecision[]): Map<number, ChainOrder> {
  const chunks = new Map<string, { dimension: string; chunk: [number, number]; heads: { pos: [number, number, number]; index: number }[] }>();
  for (const [index, { blocks: [first] }] of groups.entries()) {
    if (first.kind !== "repeat" || !first.auto || chains[index]?.status !== "runtime" || !chains[index]!.deferred) continue;
    const chunk: [number, number] = [first.pos[0] >> 4, first.pos[2] >> 4];
    const id = `${first.dimension} repeat ${chunk.join(",")}`;
    if (!chunks.has(id)) chunks.set(id, { dimension: first.dimension, chunk, heads: [] });
    chunks.get(id)!.heads.push({ pos: first.pos, index });
  }
  const orders = new Map<number, ChainOrder>();
  for (const [input, { dimension, chunk, heads }] of chunks) {
    if (heads.length < 2) continue;
    for (const [rank, { index }] of savedRepeatOrder(world.chunk(dimension, ...chunk), heads).entries()) orders.set(index, { input, rank });
  }
  return orders;
}

type Compiled = Map<number, { chain: RuntimeChain; at?: { dimension: string; pos: CommandBlockInfo["pos"] } }>;
type Groups = ReturnType<typeof groupCommandChains>;

/** Finds chains that share state and moves whole chains behind the command blocks of the tick. */
class DeferredChains {
  private readonly parsed = new Map<string, CommandIR | undefined>();
  private readonly footprints = new Map<number, StateAccess[]>();
  private readonly recompiled = new Map<number, RuntimeChain | undefined>();
  private readonly groups: Groups;
  private readonly chains: ChainDecision[];
  private readonly compiled: Compiled;
  private readonly parser: CommandParser;
  private readonly functions: RuntimeState;
  private readonly compile: (blocks: Groups[number]["blocks"]) => ReturnType<typeof compileRuntimeChain>;

  constructor(groups: Groups, chains: ChainDecision[], compiled: Compiled, parser: CommandParser, functions: RuntimeState,
    compile: (blocks: Groups[number]["blocks"]) => ReturnType<typeof compileRuntimeChain>) {
    this.groups = groups;
    this.chains = chains;
    this.compiled = compiled;
    this.parser = parser;
    this.functions = functions;
    this.compile = compile;
  }

  private parse(source: string): CommandIR | undefined {
    if (!this.parsed.has(source)) {
      const result = this.parser.parse(source);
      this.parsed.set(source, result.ok ? toCommandIR(source, result.nodes) : undefined);
    }
    return this.parsed.get(source);
  }

  private footprint(index: number): StateAccess[] {
    let found = this.footprints.get(index);
    if (!found) this.footprints.set(index, found = chainStateAccesses(this.groups[index]!.blocks, source => this.parse(source), this.functions));
    return found;
  }

  /** A state that one chain writes and the other reads or writes. */
  private sharedState(a: number, b: number): string | undefined {
    return this.footprint(a).find(x => this.footprint(b).some(y => sameState(x.state, y.state) && accessesConflict(x, y) && !sameBlock(x, y)))?.state;
  }

  /** The chains that share blocks with this one, itself included. They must all run in the same phase (#463). */
  private joined(index: number): readonly number[] {
    return this.groups[index]!.joined ?? [index];
  }

  private moveTogether(a: number, b: number): string | undefined {
    return this.joined(a).includes(b) ? "合流した先の同じブロック" : this.sharedState(a, b);
  }

  /** Chains that BE runs among the command blocks of the tick. */
  private undeferred(): number[] {
    return this.chains.flatMap((chain, index) => chain.status === "native" || chain.status === "runtime" && !chain.deferred ? [index] : []);
  }

  /** The runtime form of a chain. A native chain runs every block on BE, so do not trade a block for the shift. */
  private runtimeForm(index: number): RuntimeChain | undefined {
    if (this.chains[index]!.status !== "native") return this.compiled.get(index)?.chain;
    if (!this.recompiled.has(index)) {
      const { blocks } = this.groups[index]!;
      const result = runtimeDimensions.includes(blocks[0].dimension) ? this.compile(blocks) : undefined;
      this.recompiled.set(index, !result || "reason" in result || result.skipped.length ? undefined : result.chain);
    }
    return this.recompiled.get(index);
  }

  private defer(index: number, reason: string): boolean {
    const chain = this.runtimeForm(index);
    // The blocks that joined chains share are disabled, so no head may stay native.
    if (!chain || !this.joined(index).every(other => this.runtimeForm(other))) return false;
    const { head, blocks, shape, at, skipped, unresolved } = this.chains[index]!;
    this.compiled.set(index, { ...this.compiled.get(index), chain: { ...chain, deferred: true } });
    this.chains[index] = { head, blocks, status: "runtime", launcherId: `${chainLaunchPrefix}${index}`, deferred: true, reason,
      ...(shape ? { shape } : {}), ...(at ? { at } : {}), ...(skipped ? { skipped } : {}), ...(unresolved ? { unresolved } : {}) };
    return true;
  }

  /**
   * #93 decision 2: a partial tick shift is fatal. Every deferred chain takes along every
   * chain that reads or writes the same score, tag, storage or advancement, transitively, so that they keep their order after the
   * shift. The detection is conservative and does not check whether the chains actually run in the same tick.
   * A chain that cannot run on the runtime stays as it is; the `runtime_native_state` hazard reports it.
   */
  pullSharedState(seeds: readonly number[]): void {
    const candidates = this.undeferred();
    const queue = [...seeds];
    const origin = new Map<number, number>();
    for (const current of queue) {
      for (const other of candidates) {
        if (origin.has(other)) continue;
        const state = this.moveTogether(current, other);
        if (state === undefined) continue;
        const seed = origin.get(current) ?? current;
        origin.set(other, seed);
        if (this.defer(other, sharedStateReason(this.groups[seed]!.blocks[0], state))) queue.push(other);
      }
    }
  }

  /**
   * #1241: BE permutes the always-active repeaters of a chunk every tick. Those that share state run from the runtime
   * queue in Java's order instead. All chains connected by shared state move together or not at all: a chain that has
   * to stay (`fixed`, or not runnable on the runtime) would otherwise run on the wrong side of the moved ones every tick.
   * The `repeat_block_state` hazard reports the pairs that stay.
   */
  deferSharedRepeaters(ordered: readonly (readonly number[])[], fixed: ReadonlySet<number>): void {
    const settled = new Set<number>();
    for (const members of ordered) for (const [i, a] of members.entries()) {
      if (settled.has(a) || this.chains[a]!.deferred) continue;
      const partner = members.slice(i + 1).find(b => !this.chains[b]!.deferred && this.sharedState(a, b) !== undefined);
      if (partner === undefined) continue;
      const component = [a];
      const rest = new Set(this.undeferred());
      rest.delete(a);
      for (const current of component) for (const other of rest) {
        if (this.moveTogether(current, other) === undefined) continue;
        rest.delete(other);
        component.push(other);
      }
      for (const index of component) settled.add(index);
      if (component.some(index => fixed.has(index) || !this.runtimeForm(index))) continue;
      this.defer(a, deferredRepeatOrder);
      this.pullSharedState([a]);
    }
  }
}

/** The always-active repeaters of each chunk whose Java order is known, in that order. */
function orderedRepeaters(world: JavaWorld, groups: Groups, chains: readonly ChainDecision[]): number[][] {
  const chunks = new Map<string, { pos: [number, number, number]; index: number; dimension: string }[]>();
  for (const [index, { blocks: [first] }] of groups.entries()) {
    if (first.kind !== "repeat" || !first.auto || chains[index]!.status === "unsupported") continue;
    const id = `${first.dimension} ${first.pos[0] >> 4},${first.pos[2] >> 4}`;
    const heads = chunks.get(id);
    if (heads) heads.push({ pos: first.pos, index, dimension: first.dimension });
    else chunks.set(id, [{ pos: first.pos, index, dimension: first.dimension }]);
  }
  return [...chunks.values()].filter(heads => heads.length > 1).map(heads =>
    savedRepeatOrder(world.chunk(heads[0]!.dimension, heads[0]!.pos[0] >> 4, heads[0]!.pos[2] >> 4), heads).map(({ index }) => index));
}

export function rewriteWorldCommands(javaDir: string, res: RewriteResources, mappings?: MappingLookup): CommandRewriteReport {
  return prepareWorldCommands(javaDir, res, mappings).report;
}

/** Block tags (#1275) and lost block states (#1341) in the click commands of signs that the runtime cannot judge. */
function signBlockConditions({front, back}: TemplateSignClicks["clicks"], tags: BlockTags, mappings: MappingLookup | undefined): string[] {
  return [...front, ...back].flatMap(({command}) => {
    const decoded = deserializeCommandIR(command), issues = decoded.ok && mappings ? [...lostStateWarnings(decoded.document.ir, mappings)] : [];
    for (let ir: CommandIR | undefined = decoded.ok ? decoded.document.ir : undefined; ir; ir = ir.command?.run) {
      const rejection = tags.rejection(ir);
      issues.push(...rejection ? [rejection] : tags.warnings(ir));
    }
    return issues;
  });
}

export function prepareWorldCommands(javaDir: string, res: RewriteResources, mappings?: MappingLookup, runtime?: {
  datapacks: Datapacks;
  nativeCommands: [string, string][];
  lecterns?: LecternStructures;
  blockTags?: BlockTags;
  placeTemplate?: RewriteContext["placeTemplate"];
  /** Compiles the signs of the templates, when the world has LOAD blocks that place them (#1171). */
  templateSigns?: TemplateStructures["signClicks"];
  recipes?: RecipeTable;
  savedMaps?: ReadonlySet<number>;
  packTexts?: PackTexts;
  refusedLootTables?: ReadonlyMap<string, string>;
  functionSites?: FunctionSites;
  omittedFunctions?: ReadonlySet<string>;
  /** What the saved `schedule` entries run (#1830). */
  scheduled?: readonly CommandIR[];
  /** The entities of the world and its structures, with their tags. */
  savedEntities?: () => Iterable<TaggedEntity>;
}): { report: CommandRewriteReport; executorLines: Diagnostic[]; runtimeChains: Record<string, RuntimeChain>; signClicks: SignClickTable; signTexts: SignTextTable; containerLocks: ContainerLockTable; remembered?: RememberedBlocks; loadBlocks: LoadBlockTable; dispensers: DispenserTable; placedItems: PlacedItemReport; itemRestores: PlacedItemRestore[]; savedBlocks: SavedBlocks; pendingTicks: PendingTick[]; packFunctions: PackFunctions; worldLines: WorldLine[] } {
  const world = new JavaWorld(javaDir);
  const dataVersion = world.dataVersion();
  const grammar = worldRewriteContext(res, dataVersion, mappings);
  const textFormat = grammar?.textFormat ?? textFormatFor(dataVersion);
  const ctx = grammar?.ctx;
  if (ctx && runtime?.placeTemplate) ctx.placeTemplate = runtime.placeTemplate;
  if (ctx && runtime?.recipes) ctx.recipes = runtime.recipes;
  if (ctx && runtime?.savedMaps) ctx.savedMaps = runtime.savedMaps;
  if (ctx && runtime?.packTexts) ctx.packTexts = runtime.packTexts;
  if (ctx && runtime?.refusedLootTables) ctx.refusedLootTables = runtime.refusedLootTables;
  if (ctx && runtime?.blockTags) ctx.blockTags = runtime.blockTags;
  const unavailable: RewriteResult = {
    status: "unsupported",
    issues: [{ severity: "unsupported", message: `DataVersion ${dataVersion ?? "不明"} の文法がない。${missingGrammarGuidance({ dataVersion })}` }],
  };
  const counts: CommandRewriteReport["counts"] = { rewritten: 0, unchanged: 0, unsupported: 0, invalid: 0 };
  const commandBlocks: CommandBlockRewrite[] = [];
  const chains: ChainDecision[] = [];
  const runtimeChains: Record<string, RuntimeChain> = {};
  const functions = new RuntimeState();
  const omittedFunctions = runtime?.omittedFunctions, functionSites = runtime?.functionSites, savedEntities = runtime?.savedEntities;
  let invalidPack = false;
  let packUnavailable = "ランタイムパックを生成しない呼び出し";
  if (runtime) {
    // The lines stay encoded: `serializeCommandIR` already checked each one, and decoding all of them again took
    // seconds on the largest map (#936). Later steps decode the functions and lines they need.
    try { loadDatapacks(functions, runtime.datapacks); }
    catch (error) {
      invalidPack = true;
      // Invalid pack data already prevents host initialization. Do not emit launchers for it.
      packUnavailable = `ランタイムパックを初期化できない: ${String(error)}`;
      runtime = undefined;
    }
  }
  const datapackNative = new Map(runtime?.nativeCommands);
  const lecterns = runtime?.lecterns, blockTags = runtime?.blockTags;
  const blocks: CommandBlockInfo[] = [];
  const comparators: Comparator[] = [];
  const signClicks: SignClickTable = [];
  const signTexts: SignTextTable = [];
  const signReports: SignClickReport[] = [];
  const containerLocks: ContainerLockTable = [];
  const lockIssues: ContainerLockIssue[] = [];
  const loadBlocks: LoadBlockTable = [];
  const loadIssues: LoadBlockIssue[] = [];
  const placedItems = emptyPlacedItemReport();
  const itemRestores: PlacedItemRestore[] = [];
  const dispensers: DispenserTable = [];
  const savedBlocks: SavedBlocks = {issues: [], loot: []};
  const pendingTicks: PendingTick[] = [], blockMappings = mappings ?? ctx?.mappings;
  const dimensions = world.dimensions();
  for (const dimension of dimensions) for (const chunk of world.chunks(dimension)) {
    blocks.push(...commandBlocksInChunk(chunk, dimension, ctx?.blockDefaults));
    comparators.push(...comparatorsInChunk(chunk, dimension, ctx?.blockDefaults));
    const signs = signClicksInChunk(chunk, dimension, ctx, dataVersion, ctx?.blockDefaults);
    signClicks.push(...signs.table);
    signReports.push(...signs.report);
    const clicks = new Map(signs.table);
    if (blockTags) for (const report of signs.report) {
      const sign = clicks.get(signClickKey(report.dimension, report.pos));
      if (sign) report.issues.push(...signBlockConditions(sign, blockTags, mappings ?? ctx?.mappings));
    }
    if (BEDROCK_DIMENSIONS.has(dimension)) {
      itemRestores.push(...placedItemsInChunk(chunk, dimension, dataVersion, placedItems, mappings ?? ctx?.mappings));
      const at = blockEntities(chunk).filter(be => child(be, "id")?.value === "minecraft:dispenser").flatMap(be => ["x", "y", "z"].map(axis => num(child(be, axis))));
      if (at.length) dispensers.push([dimension, at]);
      savedBlocksInChunk(chunk, dimension, savedBlocks);
      if (blockMappings) pendingTicks.push(...savedTicksInChunk(chunk, dimension, blockMappings, ctx?.blockDefaults));
      signTexts.push(...signTextsInChunk(chunk, dimension, ctx, dataVersion, ctx?.blockDefaults));
      const locks = containerLocksInChunk(chunk, dimension, ctx, dataVersion, ctx?.blockDefaults);
      containerLocks.push(...locks.table);
      lockIssues.push(...locks.issues);
      if (runtime?.placeTemplate) {
        const loads = loadBlocksInChunk(chunk, dimension, ctx?.blockDefaults);
        loadBlocks.push(...loads.table);
        loadIssues.push(...loads.issues);
      }
    }
  }
  const templateSigns = ctx && loadBlocks.length && runtime?.templateSigns ? runtime.templateSigns(ctx, clicks => blockTags ? signBlockConditions(clicks, blockTags, mappings ?? ctx.mappings) : []) : [];
  const facingBlocks = ctx && runtime ? testedFacings([runtime.datapacks, signClicks, templateSigns], blocks.map(block => block.command), ctx) : new Set<string>();
  const types = ctx ? rememberedTypes(facingBlocks, mappings ?? ctx.mappings) : [];
  const remembered: RememberedBlocks | undefined = types.length ? {types, saved: []} : undefined;
  if (remembered) for (const dimension of dimensions) {
    const saved: number[] = [];
    if (BEDROCK_DIMENSIONS.has(dimension)) for (const chunk of world.chunks(dimension)) savedFacings(chunk, facingBlocks, saved, ctx?.blockDefaults);
    if (saved.length) remembered.saved.push([dimension, saved]);
  }
  const results = new Map<string, { entry: CommandBlockRewrite; replacement?: string; disable?: boolean }>();
  const rewritten = new Map<string, RewriteResult>();
  const successRead = successReadBlocks(blocks, comparators), compared = successReadBlocks([], comparators);
  const worldLines: WorldLine[] = [];
  const standTurns = new Map<string, NonNullable<ReturnType<typeof losesStandPitch>>>();
  /** Sources that may move or turn a mob which the runtime keeps as it is (#1306, #1954). */
  const heldMoves = new Set<string>();
  /** Sources that clear every effect, the glow that the runtime keeps among them (#2204). */
  const glowClears = new Set<string>();
  for (const block of blocks) {
    if (!block.command.trim()) continue;
    const source = block.command;
    let r = rewritten.get(source);
    if (!r) {
      r = ctx ? rewriteCommand(source, ctx) : unavailable;
      rewritten.set(source, r);
    }
    counts[r.status]++;
    const entry: CommandBlockRewrite = { dimension: block.dimension, pos: block.pos, java: block.command, status: r.status, issues: r.status === "invalid" ? [] : [...r.issues] };
    if (ctx) {
      const parsed = ctx.parser.parse(source);
      const ir = parsed.ok ? toCommandIR(source, parsed.nodes) : undefined;
      const shown = ir && !successRead.has(key(block.dimension, block.pos)) ? effectOnly(ir) : undefined;
      if (shown) entry.effectOnly = shown;
      const turns = ir && losesStandPitch(ir);
      if (turns) standTurns.set(source, turns);
      if (ir && movesStoppedMob(ir)) heldMoves.add(source);
      if (ir && clearsGlowing(ir)) glowClears.add(source);
      const normalized = ir && normalizeCommandIR(ir, ctx.sourceVersion ?? fixedJavaVersion, ctx.blockDefaults);
      if (ir) worldLines.push({ where: reportSite(block.dimension, block.pos), dimension: block.dimension, ir: normalized?.ok ? normalized.ir : ir });
      if (normalized?.ok) {
        for (const message of [...prepareClickText(normalized.ir, ctx), ...storedClickProblems(normalized.ir)]) entry.issues.push({severity: "warning", message});
        for (const message of assessEntityNbt({status: "parsed", ir: normalized.ir}).warnings) entry.issues.push({severity: "warning", message});
      }
    }
    if (r.status === "invalid") entry.error = `${r.message}（${r.position}文字目）`;
    const native = r.status === "rewritten" || r.status === "unchanged" ? r.command : undefined;
    if (native !== undefined) entry.bedrock = native;
    results.set(key(block.dimension, block.pos), { entry, ...(native === undefined ? {} : { replacement: native }) });
  }
  for (const [at, { front, back }] of signClicks) for (const { command } of [...front, ...back]) {
    const decoded = deserializeCommandIR(command), [dimension, ...pos] = at.split(" ");
    if (decoded.ok) worldLines.push({ where: `${reportSite(dimension!, pos.map(Number))} の看板`, dimension: dimension!, ir: decoded.document.ir });
  }
  for (const {where, clicks: {front, back}} of templateSigns) for (const {command} of [...front, ...back]) {
    const decoded = deserializeCommandIR(command);
    if (decoded.ok) worldLines.push({where, ir: decoded.document.ir});
  }
  const executorLines = functionSites ? executorDiagnostics(functions, functionSites, () => {
    if (!ctx || invalidPack) return undefined;
    const version = ctx.sourceVersion ?? fixedJavaVersion;
    const commands = blocks.flatMap(({command}) => {
      const source = command.trim(), parsed = ctx.parser.parse(source);
      const normalized = parsed.ok ? normalizeCommandIR(toCommandIR(source, parsed.nodes), version, ctx.blockDefaults) : undefined;
      if (!normalized?.ok) return [];
      setIrTextFormat(normalized.ir, textFormat);
      prepareClickText(normalized.ir, ctx);
      prepareBlockPlacement(normalized.ir, ctx);
      return [{ir: normalized.ir, kinds: executorKinds.none}];
    });
    const signs = [...signClicks.map(([, clicks]) => clicks), ...templateSigns.map(({clicks}) => clicks)].flatMap(({front, back}) => [...front, ...back]).flatMap(({command}) => {
      const decoded = deserializeCommandIR(command);
      return decoded.ok ? [{ir: decoded.document.ir, kinds: executorKinds.player}] : [];
    });
    return [...commands, ...signs, ...(runtime?.scheduled ?? []).map(ir => ({ir, kinds: executorKinds.none}))];
  }, savedEntities) : [];
  if (heldMoves.size && !worldStopsMobs(functions, blocks.map(({command}) => command), savedEntities)) heldMoves.clear();
  if (glowClears.size && !worldGlows(functions, blocks.map(({command}) => command))) glowClears.clear();
  const waterMappings = mappings ?? ctx?.mappings;
  const overWater = ctx && runtime && waterMappings ? writesOverWater(blocks, source => {
    const parsed = ctx.parser.parse(source);
    return parsed.ok ? toCommandIR(source, parsed.nodes) : undefined;
  }, functions, waterMappings, (dimension, x, z) => world.chunk(dimension, x, z), ctx.blockDefaults) : new Set<CommandBlockInfo>();
  const groups = groupCommandChains(blocks);
  /** Groups that compiled to runtime chains, with the block that needed the runtime (absent when pulled in). */
  const compiled: Compiled = new Map();
  const deferredSeeds: number[] = [];
  const compile = (blocks: Groups[number]["blocks"]) => grammar && runtime && runtimeDimensions.includes(blocks[0].dimension)
    ? compileRuntimeChain(blocks, grammar.ctx, grammar.version, textFormat, functions, datapackNative, lecterns, blockTags, omittedFunctions) : undefined;
  const runtimeForms = new Map<number, ReturnType<typeof compile>>();
  /** The runtime forms of a chain and of the chains joined with it: the first that is rejected, or its own. */
  const compileJoined = (index: number, members: readonly number[]) => {
    for (const member of members) if (!runtimeForms.has(member)) runtimeForms.set(member, compile(groups[member]!.blocks));
    const failed = members.find(member => { const result = runtimeForms.get(member); return !result || "reason" in result; });
    return { from: failed ?? index, result: runtimeForms.get(failed ?? index), whole: members.every(member => {
      const result = runtimeForms.get(member);
      return result && !("reason" in result) && !result.skipped.length;
    }) };
  };
  for (const [index, group] of groups.entries()) {
    const [first] = group.blocks;
    // Chains that share blocks run in one way, because the runtime disables the blocks that it takes over (#463).
    const joined = group.joined ? [index, ...group.joined.filter(other => other !== index)] : [index];
    const members = [...new Set(joined.flatMap(other => groups[other]!.blocks))];
    const reports = joined.every(other => other >= index);
    const shape = [...(group.joined ? ["join" as const] : []), ...(group.loop ? ["loop" as const] : [])];
    const head = { dimension: first.dimension, pos: first.pos };
    const sites = group.blocks.map(block => block.pos);
    const site = { head, blocks: sites, ...(shape.length ? { shape } : {}) };
    const unsupported = members.find(block => {
      const status = results.get(key(block.dimension, block.pos))?.entry.status;
      return status === "unsupported" || status === "invalid";
    });
    // Bedrock would run these, but only the runtime sees a pulse within one tick (#1048).
    const pulse = !unsupported && !group.reason && loadBlocks.length ? members.find(block => powersLoadBlock(block.command)) : undefined;
    const pulsed = pulse && compileJoined(index, joined);
    const runsPulse = pulsed?.whole;
    if (pulse && !runsPulse && reports) loadIssues.push({kind: "trigger", where: `${pulse.dimension} ${pulse.pos.join(" ")}`, subject: pulse.command,
      reason: pulsed?.result && "reason" in pulsed.result ? pulsed.result.reason : "チェーンをランタイムで実行できない"});
    // Bedrock would run these too, but the runtime would not learn the facing of what they place (#1341).
    const turn = !unsupported && !runsPulse && !group.reason && remembered ? members.find(block => movesFacings(block.command, facingBlocks)) : undefined;
    const turned = turn && compileJoined(index, joined);
    const runsTurn = turned?.whole;
    if (turn && !runsTurn && reports) results.get(key(turn.dimension, turn.pos))!.entry.issues.push({severity: "warning",
      message: `${untrackedFacing}（${turned?.result && "reason" in turned.result ? turned.result.reason : "チェーンをランタイムで実行できない"}）`});
    // Bedrock would run these too, but the runtime would not learn a small pitch of an armor stand (#603). A comparator needs Bedrock's success.
    const kept = !unsupported && !runsPulse && !runsTurn && !group.reason && standTurns.size ? members.filter(block => standTurns.has(block.command)) : [];
    const tilt = members.some(block => compared.has(key(block.dimension, block.pos))) ? undefined : kept.find(block => standTurns.get(block.command) === "always");
    const runsTilt = tilt && compileJoined(index, joined).whole;
    if (!runsTilt && reports) for (const block of kept) results.get(key(block.dimension, block.pos))!.entry.issues.push({severity: "warning", message: lostStandPitch});
    // The runtime would put a mob with `NoAI` back where it was (#1306).
    const nudges = !unsupported && !runsPulse && !runsTurn && !runsTilt && !group.reason && heldMoves.size ? members.filter(block => heldMoves.has(block.command)) : [];
    const nudge = members.some(block => compared.has(key(block.dimension, block.pos))) ? undefined : nudges[0];
    const runsNudge = nudge && compileJoined(index, joined).whole;
    if (!runsNudge && reports) for (const block of nudges) results.get(key(block.dimension, block.pos))!.entry.issues.push({severity: "warning", message: movedHeldMob});
    // The runtime keeps the glow, which Bedrock does not clear (#2204).
    const fades = !unsupported && !runsPulse && !runsTurn && !runsTilt && !runsNudge && !group.reason && glowClears.size ? members.filter(block => glowClears.has(block.command)) : [];
    const fade = members.some(block => compared.has(key(block.dimension, block.pos))) ? undefined : fades[0];
    const runsFade = fade && compileJoined(index, joined).whole;
    if (!runsFade && reports) for (const block of fades) results.get(key(block.dimension, block.pos))!.entry.issues.push({severity: "warning", message: keptGlowing});
    // Bedrock would leave the water of the blocks that these replace (#2262).
    const soaks = !unsupported && !runsPulse && !runsTurn && !runsTilt && !runsNudge && !runsFade && !group.reason && overWater.size ? members.filter(block => overWater.has(block)) : [];
    const soak = members.some(block => compared.has(key(block.dimension, block.pos))) ? undefined : soaks[0];
    const runsSoak = soak && compileJoined(index, joined).whole;
    if (!runsSoak && reports) for (const block of soaks) results.get(key(block.dimension, block.pos))!.entry.issues.push({severity: "warning", message: keptWater});
    const needsRuntime = unsupported ?? (runsPulse ? pulse : runsTurn ? turn : runsTilt ? tilt : runsNudge ? nudge : runsFade ? fade : runsSoak ? soak : undefined);
    if (group.reason) {
      chains.push({ ...site, status: "unsupported", reason: group.reason });
    } else if (!needsRuntime) {
      chains.push({ ...site, status: "native", reason: "全コマンドを BE コマンドとして保持できる" });
    } else if (!grammar || !runtime) {
      chains.push({ ...site, status: "unsupported", reason: !grammar
        ? unavailable.issues[0]!.message
        : packUnavailable });
    } else if (!runtimeDimensions.includes(first.dimension)) {
      chains.push({ ...site, status: "unsupported", reason: "ランタイムで未対応のディメンション" });
    } else {
      const { from, result } = compileJoined(index, joined);
      if (!result || "reason" in result) {
        chains.push({ ...site, status: "unsupported", reason: result?.reason ?? packUnavailable, ...(result ? { at: result.at } : {}),
          stops: chainStops(groups[from]!.blocks, grammar.ctx, grammar.version, textFormat, functions, datapackNative, lecterns, blockTags, omittedFunctions) });
        continue;
      }
      const at = { dimension: needsRuntime.dimension, pos: needsRuntime.pos };
      compiled.set(index, { chain: result.chain, at });
      if (result.deferred) deferredSeeds.push(index);
      chains.push({ ...site, status: "runtime", launcherId: `${chainLaunchPrefix}${index}`, ...(result.deferred ? { deferred: true as const } : {}),
        reason: result.deferred === "success" ? deferredSuccess : result.deferred === "nbt" ? deferredNbt : result.deferred === "reward" ? deferredReward : result.deferred === "trigger" ? deferredTrigger : result.deferred === "macro" ? deferredMacro : result.deferred === "bedrock" ? deferredBedrock : result.deferred ? deferredReads : runsTurn ? "BE で失われるボタン・レバーの向きを覚えるため、チェーン全体をランタイムで実行する" : runsTilt ? standPitchChain : runsNudge ? heldMobChain : runsFade ? glowingClearChain : runsSoak ? waterChain : pulse ? "LOAD ストラクチャーブロックを起動し得る命令があり、チェーン全体をランタイムで実行する" : "BE コマンド 1 個に変換できない命令があり、チェーン全体をランタイムで実行する",
        at, ...(result.skipped.length ? { skipped: result.skipped } : {}), ...(result.unresolved.length ? { unresolved: result.unresolved } : {}) });
    }
  }
  if (grammar && runtime) {
    const deferral = new DeferredChains(groups, chains, compiled, grammar.ctx.parser, functions,
      chain => compileRuntimeChain(chain, grammar.ctx, grammar.version, textFormat, functions, datapackNative, lecterns, blockTags, omittedFunctions));
    deferral.pullSharedState(deferredSeeds);
    deferral.deferSharedRepeaters(orderedRepeaters(world, groups, chains), chainsReadOutside(blocks, groups, chains, comparators));
  }
  const kills = ctx && new NativeKills(ctx);
  for (const [index, group] of groups.entries()) {
    // The runtime's own `kill` drops nothing (#709).
    if (!kills || chains[index]!.status === "runtime") continue;
    for (const block of group.blocks) {
      const location = key(block.dimension, block.pos);
      const result = results.get(location);
      const parsed = result?.replacement === undefined ? undefined : ctx.parser.parse(block.command);
      const replacement = parsed?.ok ? kills.replace(toCommandIR(block.command, parsed.nodes), result!.replacement!) : undefined;
      if (replacement !== undefined) results.set(location, { ...result, entry: { ...result!.entry, bedrock: replacement }, replacement });
    }
  }
  const inputOrder = inputOrders(world, groups, chains, ctx?.blockDefaults);
  const repeatOrder = repeatOrders(world, groups, chains);
  for (const [index, group] of groups.entries()) {
    const entry = compiled.get(index);
    const decision = chains[index]!;
    if (!entry || decision.status !== "runtime") continue;
    const launcherId = decision.launcherId!;
    const order = inputOrder.orders.get(index) ?? repeatOrder.get(index);
    const chain = markShared(entry.chain, group.blocks, sharedBlocks(groups, group));
    runtimeChains[launcherId] = order ? { ...chain, order } : chain;
    for (const [position, block] of group.blocks.entries()) {
      const location = key(block.dimension, block.pos);
      const replacement = position === 0 ? `je2be:run "${launcherId}" ~ ~ ~ ^ ^ ^1 ${block.dimension}` : "";
      const existing = results.get(location)?.entry ?? { dimension: block.dimension, pos: block.pos, java: block.command, status: "unchanged", issues: [] };
      results.set(location, { entry: { ...existing, bedrock: replacement }, replacement, disable: position > 0 });
    }
  }
  const heldLoads = new Set(loadBlocks.map(([at]) => at));
  for (const dimension of dimensions) {
    const dir = join(world.dimensionDir(dimension), "region");
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => REGION_NAME.test(n)).sort()) {
      const file = join(dir, name);
      const out = rewriteRegion(new Uint8Array(readFileSync(file)), decompress, (d) => new Uint8Array(deflateSync(d)), (chunk) => {
        let changed = false;
        for (const be of blockEntities(chunk)) {
          if (upgradePotSherds(be, dataVersion)) changed = true;
          if (stripEmptyingPredicates(be)) changed = true;
          const id = child(be, "id");
          const cmd = child(be, "Command");
          const pos: [number, number, number] = [num(child(be, "x")), num(child(be, "y")), num(child(be, "z"))];
          if (id?.value === "minecraft:structure_block" && heldLoads.has(containerLockKey(dimension, pos))) {
            // Bedrock places nothing without a name, so only the runtime loads the template.
            be.value.set("name", nbt.string(""));
            changed = true;
          }
          if (id?.type !== "string" || id.value !== "minecraft:command_block") continue;
          const result = results.get(key(dimension, pos));
          if (!result) continue;
          const { entry, replacement, disable } = result;
          if (replacement !== undefined && replacement !== cmd?.value) {
            be.value.set("Command", nbt.string(replacement));
            changed = true;
          }
          if (disable) {
            be.value.set("auto", nbt.byte(0));
            be.value.set("powered", nbt.byte(0));
            be.value.set("SuccessCount", nbt.int(0));
            changed = true;
          }
          if (entry.status !== "unchanged" || entry.issues.length || replacement !== undefined && replacement !== entry.java || disable) commandBlocks.push(entry);
        }
        return changed ? chunk : undefined;
      });
      if (out) writeFileSync(file, out);
    }
  }
  const hazards = detectChainHazards({
    blocks, comparators, parser: ctx?.parser, functions,
    chains: groups.map((group, index) => ({ blocks: group.blocks, decision: chains[index]!, ...(repeatOrder.has(index) ? { order: repeatOrder.get(index)! } : {}) })),
  });
  hazards.push(...inputOrder.hazards);
  return { report: { textFormat, counts, commandBlocks, chains, hazards, ...(signReports.length ? { signs: signReports } : {}), ...(lockIssues.length ? { containerLocks: lockIssues } : {}), ...(loadIssues.length ? { loadBlocks: loadIssues } : {}) }, executorLines, runtimeChains, signClicks, signTexts, containerLocks, ...(remembered && {remembered}), loadBlocks, dispensers, placedItems, itemRestores, savedBlocks, pendingTicks, packFunctions: kills?.functions ?? new Map(), worldLines };
}
