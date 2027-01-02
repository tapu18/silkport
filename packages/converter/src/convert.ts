import { visitSerializedCommands } from "./serialized-commands.ts";
import { craftedItemNeeds, blockReadNeeds, blockReadTable, comparedMovingBlocks, minedBlockNeeds, usedItemNeeds, namedBlockTags } from "./block-reads.ts";
import { localPathRemover } from "./local-paths.ts";
import { LecternStructures } from "./lectern-structures.ts";
// Java ワールドを BE ワールドに変換する（#61、docs/design.md 4章・docs/design/world-writeback.md）。
// 地形・ブロック・コマンドブロック・額縁・絵画は Chunker に任せ、スコアとほかの対応エンティティは、
// BE の初回読み込み時に書き込むビヘイビアーパック（初期化パック）として出す。
// コマンドブロックのコマンドは、Chunker に渡す前の Java ワールドのコピーで BE の書き方に書き換える（#62）。
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { eventCriterion, isSupportedCriterion, resistedLoss, loadDatapacks, minedBlockTable, usedItemTable, movingBlockStates, RuntimeState, serializeStorage, storablePart, versionRulesFor, type Datapacks, type MappingTables, type ObjectiveScores, type PlacedEntity, type RememberedBlocks, type RuntimeChain, type SavedTeam, type ContainerLockTable, type DispenserTable, type LoadBlockTable, type SignClickTable, type SignTextTable, type TemplateContents } from "@je2be/core";
import { unavailableTemplates } from "./load-blocks.ts";
import { DEFAULT_CHUNKER_FORMAT, SCRIPT_API_VERSION } from "./bedrock-target.ts";
import { stopMobEvents, writePendingTicks, type PendingTick } from "./bedrock-db.ts";
import { holdUnderEntities } from "./saved-ticks.ts";
import { runChunker } from "./chunker-process.ts";
import { terrainCommandMappings, writeChunkerBlockMappings } from "./chunker-block-mappings.ts";
import { prepareWorldCommands, type CommandRewriteReport, type RewriteResources } from "./command-rewrite.ts";
import { executorDiagnostics } from "./executor-lines.ts";
import { collectDatapacks } from "./datapacks.ts";
import type { DisplayCommandWarning } from "./display-pack.ts";
import { configureOutputWorld, initScriptModule, writeInitPack } from "./init-pack-writer.ts";
import { collectInitialGameRules, type InitialGameRulesReport } from "./initial-game-rules.ts";
import { collectInitialBossbars, type SavedBossbarReport } from "./initial-bossbars.ts";
import type { ForeignSpawn, RaisedSpawn } from "./initial-spawn.ts";
import { collectInitialSchedules, scheduledCalls, uncallableSchedules, type SavedScheduleReport } from "./initial-schedules.ts";
import { collectInitialWorldSettings, type DifficultyLockWarning } from "./initial-world-settings.ts";
import { assertMappingNotices, writeMappingNotices } from "./license-notices.ts";
import { JavaWorld, type CustomDimension, type GeneratedStructures, type SavedWorldBorder, type WorldResourcePack } from "./java-world.ts";
import { collectSavedForceload, type SavedForceloadReport } from "./saved-forceload.ts";
import { DISPLAY_SETTINGS, markReferences, type References, type WorldLine } from "./warning-references.ts";
import { assertPlainWorldTree, copyWorldTree } from "./world-copy.ts";
import type { PackFunctions } from "./native-kills.ts";
import { collectPlacedEntities, keepFrames, restorePaintingTags, type PlacedEntityReport } from "./placed-entities.ts";
import type { BedrockRewrite } from "./bedrock-rewrites.ts";
import type { Tier3Result } from "./tier3-rewrites.ts";
import { restorePlacedItems, restoresPotion, type PlacedItemReport, type PlacedItemRestore } from "./placed-items.ts";
import type { SavedBlockIssue, SavedBlocks } from "./saved-blocks.ts";
import type { CraftedRoutes } from "./recipes.ts";
import { writeTextPack } from "./resource-pack-text.ts";
import { readResourcePack, type ResourcePackModels } from "./resource-pack.ts";
import { resolveSavedLoot, writeSavedLoot, type SavedLoot } from "./saved-loot.ts";
import { TemplateStructures, type GeneratedStructureIssue } from "./template-structures.ts";

export { DEFAULT_CHUNKER_FORMAT, SCRIPT_API_VERSION };

export interface ConvertOptions {
  /** java コマンドのパス（Chunker を動かす） */
  java: string;
  /** Chunker の CLI の jar */
  chunkerJar: string;
  /** Chunker の出力形式（既定 BEDROCK_R26_70） */
  format?: string;
  /** コマンドの書き換えに使う文法・対応表。省略するとコマンドを書き換えない */
  rewrite?: RewriteResources;
  /**
   * javaDir が呼び出し側の作った安全な作業コピーで、変換中に書き換えてよいとき true（#626）。
   * ワールド全体の2回目のコピーを省く。省略時は原本を汚さないよう作業コピーを作る。
   */
  ownedInput?: boolean;
  /** Tier3 の BE 側の実装（#1152）。置き換える関数の Java の本文は、入力のコピーで空にしておく */
  bedrockRewrites?: readonly BedrockRewrite[];
}

export interface SkippedScore {
  objective: string;
  participant: string;
  reason: string;
  /** このスコアを読む行（#1800） */
  references?: References;
}

/** 保存済みの目的変数の設定のうち、ランタイムが再現しないもの（#855） */
export interface UnsupportedObjective {
  objective: string;
  /** `criterion_partial`: 対応する判定基準だが、数えないものがある（#2182） */
  kind: "criterion" | "criterion_partial" | "render_type";
  /** 保存されている値（CriteriaName・RenderType） */
  value: string;
}

export interface ConvertReport {
  rewrites?: Tier3Result[];
  /** 初期化パックに入れた目的変数と参加者の数 */
  scores: { objectives: number; participants: number; skipped: SkippedScore[];
    /** 値は移すが、判定基準か描画の種類を再現しない目的変数（#855） */
    unsupported?: UnsupportedObjective[];
    /** プレイヤーが /trigger で変える目的変数（保存済みと、関数・コマンドブロックで追加するもの）。BE では /je2be:trigger で入力する（#724） */
    triggers?: string[];
    /** 跳んだ回数（minecraft.jump）を数える目的変数。保存済みと、関数・コマンドブロックで追加するもの（#2183） */
    jumps?: string[];
    /** unsupported と triggers・jumps の目的変数を読む行（#1800）。見つかったものだけ */
    references?: ({ objective: string } & References)[];
    /** scoreboard.dat に保存されたチーム。所属だけを移す（#642・#758）。missing は、再配置しないため所属を移せないエンティティの数 */
    teams?: (SavedTeam & { missing?: number })[] };
  /** 判定基準 minecraft.crafted のアイテムごとに、数えるレシピがあるかと、数えられない作り方（#2181）。rewrite を渡したときだけ */
  craftedRoutes?: CraftedRoutes[];
  storage: { entries: number; errors: { source: string; reason: string }[] };
  /** 保存済みのカスタムボスバー（#657）。1 本もなければ省く */
  bossbars?: SavedBossbarReport;
  /** 保存済みの schedule の予約（#1830）。1 件もなければ省く */
  schedules?: SavedScheduleReport;
  gameRules?: InitialGameRulesReport;
  difficultyLock?: DifficultyLockWarning;
  /** 固体ブロックの中にあり、Java で立つ高さに上げた初期スポーン（#1766） */
  raisedSpawn?: RaisedSpawn;
  /** オーバーワールド以外にある初期スポーン。BE には座標だけが移る（#938） */
  foreignSpawn?: ForeignSpawn;
  /** 既定から変えられたワールドボーダー。BE には移さない（#867） */
  worldBorders?: SavedWorldBorder[];
  entities: PlacedEntityReport;
  savedForceload?: SavedForceloadReport;
  /** 入力ワールドにある、BE にないディメンション。地形もエンティティも移さない（#656） */
  customDimensions?: CustomDimension[];
  /** 入力ワールドに同梱されたリソースパック（#669）。BE ワールドには、表示エンティティが使うアイテムのモデルだけを入れる（#1639） */
  resourcePacks?: WorldResourcePack[];
  /** 同梱リソースパックを読めなかった理由 */
  resourcePackError?: { file: string; reason: string };
  /** 同梱リソースパックのモデルのうち、近似・省略したもの（出力するときだけ） */
  resourcePackIssues?: { file: string; reason: string }[];
  /** 同梱リソースパックのフォント・言語ファイルのうち、文の表示から落としたもの（#2069） */
  resourcePackTextIssues?: { file: string; reason: string }[];
  /** 入力ワールドの generated/ に保存された構造物の一覧（#669） */
  generatedStructures?: GeneratedStructures[];
  /** 対応表で構造物を変換したときの警告。空なら検出した全構造物を変換できた。 */
  generatedStructureIssues?: GeneratedStructureIssue[];
  datapacks: ReturnType<typeof collectDatapacks>["report"];
  displayCommands?: DisplayCommandWarning[];
  /** 容器・書見台に置かれたアイテムのうち、Chunker の変換で失われるデータ（#842。rewrite を渡したときだけ） */
  placedItems?: PlacedItemReport;
  /** 書見台の開いたページと容器のルートテーブルのうち、Java と同じにならないもの（#952。rewrite を渡したときだけ） */
  savedBlocks?: SavedBlockIssue[];
  /** コマンドブロックの書き換え（rewrite を渡したときだけ） */
  commands?: CommandRewriteReport;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UUID のスコアを、再配置時に BE のエンティティへ設定する。chunkerUuids は Chunker に渡した額縁・絵画の UUID。 */
export function selectScores(scores: ObjectiveScores[], entities: PlacedEntity[] = [], chunkerUuids: ReadonlySet<string> = new Set()): { objectives: ObjectiveScores[]; skipped: SkippedScore[] } {
  const byUuid = new Map(entities.filter((e) => e.uuid).map((e) => [e.uuid, e]));
  const skipped: SkippedScore[] = scores.flatMap(o => (o.displayLoss ?? []).map(reason => ({objective: o.objective, participant: DISPLAY_SETTINGS, reason})));
  const objectives = scores.map((o) => ({
    ...o,
    scores: o.scores.filter((s) => {
      if (!UUID.test(s.participant)) return true;
      const entity = byUuid.get(s.participant.toLowerCase());
      if (entity) entity.scores.push([o.objective, s.score]);
      else skipped.push({ objective: o.objective, participant: s.participant, ...(chunkerUuids.has(s.participant.toLowerCase())
        ? { reason: "Chunker に渡した額縁・絵画のスコアは引き継がれない" } : { reason: "UUID に対応する再配置対象がない" }) });
      return false;
    }),
  }));
  return { objectives, skipped };
}

/** 保存済みチームの所属を、再配置するエンティティと、名前で引く表に分ける。missing は再配置しないエンティティの数（チームごと、#758） */
export function selectTeamMembers(members: readonly [holder: string, team: string][], entities: readonly PlacedEntity[]): { named: [string, string][]; missing: Map<string, number> } {
  const byUuid = new Map(entities.filter(e => e.uuid).map(e => [e.uuid, e]));
  const missing = new Map<string, number>();
  const named = members.filter(([holder, team]) => {
    if (!UUID.test(holder)) return true;
    const entity = byUuid.get(holder.toLowerCase());
    if (entity) entity.team = team;
    else missing.set(team, (missing.get(team) ?? 0) + 1);
    return false;
  });
  return { named, missing };
}

/** 保存済みの目的変数から、ランタイムが再現しない判定基準と描画の種類を拾う。判定基準の対応範囲は scoreboard objectives add と同じ（#855） */
export function unsupportedObjectives(objectives: readonly ObjectiveScores[]): UnsupportedObjective[] {
  return objectives.flatMap(({ objective, criterion, renderType }): UnsupportedObjective[] => [
    ...(criterion !== undefined && !isSupportedCriterion(criterion) ? [{ objective, kind: "criterion" as const, value: criterion }] : []),
    ...(criterion !== undefined && resistedLoss(criterion) ? [{ objective, kind: "criterion_partial" as const, value: criterion }] : []),
    ...(renderType !== undefined ? [{ objective, kind: "render_type" as const, value: renderType }] : []),
  ]);
}

/** 行頭か `execute ... run`・`return run` の後ろにある、目的変数の追加。文章の中の同じ文字列は拾わない */
const rawObjective = /^\s*\/?(?:(?:execute .*?|return) run )*scoreboard objectives add (\S+) (\S+)(?:\s|$)/;
const isTrigger = (criterion: string) => criterion === "trigger";
const isJump = (criterion: string) => eventCriterion(criterion) === "minecraft.custom:minecraft.jump";

export const triggerObjectives = (objectives: readonly ObjectiveScores[], runtime: unknown, sources?: readonly string[]): string[] => objectivesWith(isTrigger, "trigger", objectives, runtime, sources);
export const jumpObjectives = (objectives: readonly ObjectiveScores[], runtime: unknown, sources?: readonly string[]): string[] => objectivesWith(isJump, "jump", objectives, runtime, sources);

/** 判定基準が合う、保存済みの目的変数と、解析済みの命令（runtime）・命令の原文（sources）が追加する目的変数。word は、その判定基準が必ず含む文字列 */
function objectivesWith(matches: (criterion: string) => boolean, word: string, objectives: readonly ObjectiveScores[], runtime: unknown, sources: readonly string[] = []): string[] {
  const names = new Set(objectives.filter(o => o.criterion !== undefined && matches(o.criterion)).map(o => o.objective));
  visitSerializedCommands(runtime, serialized => serialized.includes("objectives") && serialized.includes(word), ({ name, nodes }, macro) => {
    if (name !== "scoreboard" || nodes[0]?.name !== "objectives" || nodes[1]?.name !== "add") return;
    const text = (argument: string) => {
      const node = nodes.find(node => node.kind === "argument" && node.name === argument);
      // マクロの穴には仮の値が入っている。実際の名前は変換時に分からない。
      if (!node || macro?.arguments.some(slot => slot.start === node.start)) return undefined;
      const value = node.value;
      return value && "value" in value && typeof value.value === "string" ? value.value : undefined;
    };
    const objective = text("objective"), criterion = text("criteria");
    if (objective && criterion !== undefined && matches(criterion)) names.add(objective);
  });
  for (const source of sources) {
    const match = rawObjective.exec(source);
    if (match && matches(match[2]!)) names.add(match[1]!);
  }
  return [...names].sort();
}


/** The item models of the pack that Java loads with the world: `resources.zip`, or the copy in `resourcepacks/` of 26.x worlds. */
function readWorldResources(source: JavaWorld, packs: readonly WorldResourcePack[]): { file: string; models?: ResourcePackModels; error?: { file: string; reason: string } } {
  const version = source.dataVersion();
  const file = (version !== undefined && version >= 4786 ? packs.at(-1) : packs[0])?.file ?? "";
  if (!file) return { file };
  try {
    return { file, models: readResourcePack(join(source.dir, file), version) };
  } catch (error) {
    return { file, error: { file, reason: localPathRemover([source.dir])(error instanceof Error ? error.message : String(error)) } };
  }
}

/** Read and encode initial storage, retaining per-file and per-entry failures. */
export function collectInitialStorage(source: JavaWorld) {
  const storageErrors: { source: string; reason: string }[] = [];
  const withoutWorld = localPathRemover([source.dir]);
  const storage = source.storage((file, error) => storageErrors.push({ source: relative(source.dir, file), reason: withoutWorld(String(error)) }));
  const storageEntries: { id: string; chunks: string[] }[] = [];
  for (const [id, value] of [...storage].sort(([a], [b]) => a.localeCompare(b))) {
    try {
      if (value.type !== "compound") throw new Error("storage value is not a compound");
      const saved = storablePart(value, path => storageErrors.push({ source: id, reason: `${path}: 保存できない値のため、この値だけを落としました` }));
      const encoded = serializeStorage(saved);
      const chunks: string[] = [];
      let current = "", bytes = 0;
      for (const character of encoded) {
        const size = Buffer.byteLength(character, "utf8");
        if (bytes + size > 32767) { chunks.push(current); current = ""; bytes = 0; }
        current += character; bytes += size;
      }
      if (current) chunks.push(current);
      storageEntries.push({ id, chunks });
    } catch (error) { storageErrors.push({ source: id, reason: String(error) }); }
  }
  return { storageEntries, storageErrors };
}

/** Java ワールド（ディレクトリ）を BE ワールド（ディレクトリ）に変換する */
export function convertWorld(javaDir: string, outDir: string, opts: ConvertOptions): ConvertReport {
  return runConversion(javaDir, opts, outDir);
}

/** Collect conversion diagnostics without running Chunker or producing a BE world. */
export function analyzeWorldConversion(javaDir: string, opts: ConvertOptions): ConvertReport {
  return runConversion(javaDir, { ...opts, ownedInput: false });
}

function runConversion(javaDir: string, opts: ConvertOptions, outDir?: string): ConvertReport {
  // 読み込みより前に、入力ワールド内のシンボリックリンク・特殊ファイルを辿らずに拒否する（#626）。
  assertPlainWorldTree(javaDir);
  const format = opts.format ?? DEFAULT_CHUNKER_FORMAT;
  const tables = opts.rewrite && JSON.parse(readFileSync(opts.rewrite.mappingsJson, "utf8")) as MappingTables;
  if (opts.rewrite) assertMappingNotices(opts.rewrite.mappingsJson);
  const mappings = tables && terrainCommandMappings(tables, opts.chunkerJar, format);
  const source = new JavaWorld(javaDir);
  const generatedStructures = source.generatedStructures();
  const resourcePacks = source.resourcePacks();
  const resources = readWorldResources(source, resourcePacks);
  const templates = mappings && new TemplateStructures(mappings, tables?.items, resources.models?.items, source.dataVersion());
  templates?.addGenerated(javaDir, generatedStructures);
  const savedMaps = source.savedMaps();
  const lecterns = new LecternStructures(templates?.reservesAssetId);
  const rewrites = opts.bedrockRewrites ?? [];
  const bedrock = [...new Set(rewrites.flatMap(({functions}) => functions))];
  const datapacks = collectDatapacks(javaDir, mappings && opts.rewrite ? {mappings, blocksJson: opts.rewrite.blocksJson, ...(opts.rewrite.overrides && {overrides: opts.rewrite.overrides}), lecterns, savedMaps, ...(resources.models && {packTexts: resources.models.texts.table}), ...(templates && {templates})} : undefined, bedrock);
  const datapackData: Datapacks = { schemaVersion: 1, packs: datapacks.packs, ...(datapacks.registryTags && {registryTags: datapacks.registryTags}), ...(datapacks.damageTypes && {damageTypes: datapacks.damageTypes}) };
  if (rewrites.length) {
    datapackData.bedrock = bedrock;
    // Functions that only the implementations add have no file in any pack.
    const added = bedrock.filter(id => !datapacks.packs.some(pack => Object.hasOwn(pack.functions, id)));
    if (added.length) datapackData.packs = [{functions: Object.fromEntries(added.map(id => [id, []])), tags: {}}, ...datapackData.packs];
  }
  const { settings: rules, report: gameRules, stopSpawners, maxBlockModifications, maxCommandChainLength, maxCommandForkCount, netherPortalsClosed, stoppedMobEvents } = collectInitialGameRules(source);
  const initial = collectInitialWorldSettings(source.dir);
  const { storageEntries, storageErrors } = collectInitialStorage(source);
  const { bossbars, report: bossbarReport } = collectInitialBossbars(source);
  const { schedules, report: scheduleReport } = collectInitialSchedules(source);
  if (scheduleReport) scheduleReport.uncallable = uncallableSchedules(schedules, datapackData, datapacks.omittedFunctions);
  const version = source.dataVersion();
  // エンティティが terrain region から専用 region に移ったのは Java 1.17。
  const legacy = version === undefined || version < 2724;
  const items = tables?.items ?? [];
  const customDimensions = source.customDimensions();
  const forceload = collectSavedForceload(source);
  const placed = collectPlacedEntities(source, legacy, version, items, mappings, resources.models?.items);
  // Frames stay in the copy, but without the data that makes Chunker drop them.
  const hasEntitiesToRemove = placed.report.scheduled > 0 || placed.report.skipped.length > 0 || placed.report.frameItems !== undefined;
  const placeable = [...placed.entities, ...placed.frames.map(({entity}) => entity)];
  const { objectives, skipped } = selectScores(source.scoreboard(), placeable, placed.chunkerUuids);
  const unsupported = unsupportedObjectives(objectives);
  const { named: teamMembers, missing } = selectTeamMembers(source.teamMembers(), placeable);
  const teams = source.teams().map(team => ({ ...team, ...(missing.has(team.name) && { missing: missing.get(team.name)! }) }));
  const work = !opts.ownedInput && (opts.rewrite || hasEntitiesToRemove || stopSpawners) ? mkdtempSync(join(tmpdir(), "je2be-convert-")) : undefined;
  let mappingsWork: string | undefined;
  try {
    let input = javaDir;
    let commands: CommandRewriteReport | undefined;
    let runtimeChains: Record<string, RuntimeChain> | undefined;
    let signClicks: SignClickTable = [];
    let signTexts: SignTextTable = [];
    let containerLocks: ContainerLockTable = [];
    let dispensers: DispenserTable = [];
    let remembered: RememberedBlocks | undefined;
    let loadBlocks: LoadBlockTable = [];
    let structureTemplates: [string, string][] = [];
    let templateContents: [string, TemplateContents][] = [];
    let placedItems: PlacedItemReport | undefined;
    const itemRestores: PlacedItemRestore[] = [...placed.frameRestores];
    let savedBlocks: SavedBlocks | undefined;
    let savedLoot: SavedLoot | undefined;
    let pendingTicks: PendingTick[] = [];
    let packFunctions: PackFunctions | undefined;
    let worldLines: WorldLine[] | undefined;
    if (work || opts.ownedInput) {
      if (work) {
        input = join(work, "java");
        copyWorldTree(javaDir, input);
      }
      if (hasEntitiesToRemove) new JavaWorld(input).removeEntitiesFromChunkerCopy(legacy);
      if (stopSpawners) new JavaWorld(input).stopSpawnersInChunkerCopy();
      if (opts.rewrite) {
        const prepared = prepareWorldCommands(input, opts.rewrite, mappings, { datapacks: datapackData, nativeCommands: datapacks.nativeCommands, lecterns, blockTags: datapacks.blockTags, savedMaps, ...(resources.models && {packTexts: resources.models.texts.table}), functionSites: datapacks.functionSites, omittedFunctions: datapacks.omittedFunctions, ...(datapacks.refusedLootTables && {refusedLootTables: datapacks.refusedLootTables}), scheduled: scheduledCalls(schedules), savedEntities: () => [...placed.entities, ...placed.frames.map(({entity}) => entity), ...datapacks.templates?.entities() ?? []], placeTemplate: datapacks.templates?.rewrite, ...(datapacks.templates && {templateSigns: datapacks.templates.signClicks.bind(datapacks.templates)}), ...(datapacks.recipes && {recipes: datapacks.recipes.known}) });
        commands = prepared.report;
        datapacks.report.diagnostics.push(...prepared.executorLines);
        runtimeChains = prepared.runtimeChains;
        signClicks = prepared.signClicks;
        signTexts = prepared.signTexts;
        containerLocks = prepared.containerLocks;
        dispensers = prepared.dispensers;
        remembered = prepared.remembered;
        placedItems = prepared.placedItems;
        itemRestores.push(...prepared.itemRestores);
        savedBlocks = prepared.savedBlocks;
        pendingTicks = prepared.pendingTicks;
        packFunctions = prepared.packFunctions;
        worldLines = prepared.worldLines;
        savedLoot = resolveSavedLoot(savedBlocks.loot, {
          tables: new Map(datapackData.packs.flatMap(pack => Object.entries(pack.lootTables ?? {}))),
          predicates: new Map(datapackData.packs.flatMap(pack => Object.entries(pack.predicates ?? {}))),
          problems: datapacks.lootProblems, mappings,
        });
        loadBlocks = prepared.loadBlocks;
        if (loadBlocks.length && datapacks.templates) {
          const named = datapacks.templates.named();
          structureTemplates = named.templates;
          const issues = unavailableTemplates(loadBlocks, named);
          if (issues.length) (commands.loadBlocks ??= []).push(...issues);
        }
        const restored = datapacks.templates?.contents({
          restores: loadBlocks.length > 0, withEntities: loadBlocks.some(([, block]) => !block.ignoreEntities),
          tables: new Set(datapackData.packs.flatMap(pack => Object.keys(pack.lootTables ?? {}))),
        });
        if (restored?.issues.length) (commands.loadBlocks ??= []).push(...restored.issues);
        templateContents = restored?.contents ?? [];
      }
    }
    if (!commands) {
      // The world's commands were not read, so every function may have any executor.
      const state = new RuntimeState();
      try { loadDatapacks(state, datapackData); } catch { /* Reported as a function tag cycle; the functions are already loaded. */ }
      datapacks.report.diagnostics.push(...executorDiagnostics(state, datapacks.functionSites, () => undefined));
    }
    /** Everything that signs run: those of the world and those that LOAD blocks place (#1171). */
    const signCommands = [signClicks, templateContents.flatMap(([, {signs = []}]) => signs.flatMap(({clicks}) => clicks ?? []))];
    const entities = [...placed.entities, ...keepFrames(placed, [datapackData, signCommands], commands?.commandBlocks.map(block => block.java))];
    let displayCommands: DisplayCommandWarning[] = [];
    let resourceIssues: string[] = [];
    const packTexts = resources.models?.texts.used(JSON.stringify([datapackData, runtimeChains, signCommands, commands?.commandBlocks.map(block => block.java), storageEntries.map(({chunks}) => chunks.join(""))]));
    const crafted = datapacks.craftedRoutes?.(craftedItemNeeds(objectives.map(o => o.criterion), [datapackData, runtimeChains, signCommands]));
    // Display model warnings are cautions. All action warnings are available before emitting a BE world.
    if (outDir !== undefined) {
      const chunkerArgs = ["-jar", opts.chunkerJar, "-i", input, "-f", format, "-o", outDir];
      if (format === DEFAULT_CHUNKER_FORMAT) {
        const mappingFile = join(work ?? (mappingsWork = mkdtempSync(join(tmpdir(), "je2be-chunker-mappings-"))), "blocks.json");
        writeChunkerBlockMappings(input, mappingFile);
        chunkerArgs.push("-m", mappingFile);
      }
      runChunker(opts.java, chunkerArgs);
      if (!existsSync(join(outDir, "level.dat"))) throw new Error(`Chunker の出力に level.dat がない: ${outDir}`);
      if (savedLoot) writeSavedLoot(join(outDir, "db"), savedLoot);
      if (stoppedMobEvents) stopMobEvents(join(outDir, "db"), stoppedMobEvents);
      writePendingTicks(join(outDir, "db"), holdUnderEntities(pendingTicks, placed.entities));
      const hasRuntime = datapackData.packs.length > 0 || rewrites.length > 0 || Object.keys(runtimeChains ?? {}).length > 0 || signCommands.some(signs => signs.length > 0);
      const runtimeData = [datapackData, runtimeChains, signCommands];
      const blockTags = Object.fromEntries([...namedBlockTags(runtimeData)].sort().flatMap((id): [string, string[]][] => {
        const members = datapacks.blockTags.members(id);
        return members ? [[id, [...members]]] : [];
      }));
      if (Object.keys(blockTags).length) datapackData.registryTags = {...datapackData.registryTags, block: {tags: blockTags}};
      const needs = blockReadNeeds(runtimeData, id => blockTags[id]);
      // The runtime also reads the blocks that a `fill` or `clone` selects by their remembered facing.
      if (remembered && needs !== "all") for (const [id] of remembered.types) needs.add(id);
      const blockStates = hasRuntime && mappings ? blockReadTable(mappings.blockReadMappings(), needs) : undefined;
      const movingBlocks = mappings ? comparedMovingBlocks(runtimeData).map(id => ({id, states: movingBlockStates(id, mappings)!})) : [];
      const minedBlocks = mappings ? minedBlockTable(mappings.blockReadMappings(), minedBlockNeeds(objectives.map(o => o.criterion), runtimeData)) : [];
      const usedItems = mappings ? usedItemTable(mappings.itemMappings(), usedItemNeeds(objectives.map(o => o.criterion), runtimeData)) : [];
      if (remembered && datapacks.templates) {
        const structures = datapacks.templates.facings(new Set(remembered.types.map(([id]) => id)));
        if (structures.length) remembered.structures = structures;
      }
      const displayWarnings = writeInitPack(outDir, {
        ...(resources.models && {resources: resources.models}),
        ...(packTexts && {packTexts: packTexts.table}),
        objectives,
        entities,
        datapacks: datapackData,
        storageData: JSON.stringify(storageEntries),
        nativeCommands: datapacks.nativeCommands,
        ...(runtimeChains && {chains: runtimeChains}),
        ...(packFunctions && {functions: packFunctions}),
        items,
        lecterns,
        ...(blockStates && {blockStates}),
        ...(datapacks.macroBlocks && {macroBlocks: datapacks.macroBlocks}),
        ...(remembered && {rememberedBlocks: remembered}),
        movingBlocks,
        minedBlocks,
        usedItems,
        ...(crafted && {craftedItems: crafted.table}),
        signClicks,
        signTexts,
        savedMaps,
        savedForceload: forceload.areas,
        bossbars,
        schedules,
        teams: teams.map(({ name }) => name),
        teamMembers,
        ...(datapacks.templates && {templates: datapacks.templates.assets}),
        containerLocks,
        dispensers,
        savedPotions: restoresPotion(itemRestores.map(({item}) => item)),
        ...(loadBlocks.length && {loads: {loadBlocks, structureTemplates, ...(templateContents.length && {templateContents})}}),
        ...(datapacks.recipes && {recipes: datapacks.recipes}),
        ...(datapacks.macroReferences && {macroReferences: datapacks.macroReferences}),
        ...(datapacks.blockedRecipes && {blockedRecipes: datapacks.blockedRecipes}),
        rewrites,
        ...(maxBlockModifications !== undefined && {maxBlockModifications}),
        ...(maxCommandChainLength !== undefined && {maxCommandChainLength}),
        ...(maxCommandForkCount !== undefined && {maxCommandForkCount}),
        ...(netherPortalsClosed && {netherPortalsClosed}),
        versionRules: versionRulesFor(version),
        ...(savedLoot && {loot: savedLoot}),
      });
      displayCommands = displayWarnings.commands;
      resourceIssues = displayWarnings.resources;
      if (packTexts) writeTextPack(outDir, packTexts.languages);
      restorePlacedItems(join(outDir, "db"), itemRestores, initScriptModule(outDir));
      restorePaintingTags(join(outDir, "db"), placed.paintingTags);
      // 対応表の使用箇所（地形・コマンド・パックのデータ）によらず、ワールドとパックの両方に置く（#670）。
      if (opts.rewrite) writeMappingNotices(opts.rewrite.mappingsJson, [outDir, join(outDir, "behavior_packs", "je2be_init")]);
      configureOutputWorld(outDir, new Map([...rules, ...initial.settings]));
    }
    const blockIssues = [...savedBlocks?.issues ?? [], ...savedLoot?.issues ?? []];
    const added = [[runtimeChains, datapackData], commands?.commandBlocks.map(block => block.java)] as const;
    const triggers = triggerObjectives(objectives, ...added), jumps = jumpObjectives(objectives, ...added);
    const report: ConvertReport = {
      ...(gameRules && { gameRules }),
      ...(initial.difficultyLock && { difficultyLock: initial.difficultyLock }),
      ...(initial.raisedSpawn && { raisedSpawn: initial.raisedSpawn }),
      ...(initial.foreignSpawn && { foreignSpawn: initial.foreignSpawn }),
      ...(initial.worldBorders.length ? { worldBorders: initial.worldBorders } : {}),
      storage: { entries: storageEntries.length, errors: storageErrors },
      ...(bossbarReport && { bossbars: bossbarReport }),
      ...(scheduleReport && { schedules: scheduleReport }),
      scores: { objectives: objectives.length, participants: objectives.reduce((n, o) => n + o.scores.length, 0)
        + entities.reduce((n, e) => n + e.scores.length, 0), skipped, ...(unsupported.length ? { unsupported } : {}), ...(triggers.length ? { triggers } : {}), ...(jumps.length ? { jumps } : {}), ...(teams.length ? { teams } : {}) },
      ...(crafted?.routes.length ? { craftedRoutes: crafted.routes } : {}),
      entities: placed.report,
      ...(forceload.report.scheduled || forceload.report.omitted.length || forceload.report.errors.length ? {savedForceload: forceload.report} : {}),
      ...(customDimensions.length ? { customDimensions } : {}),
      ...(resourcePacks.length ? { resourcePacks } : {}),
      ...(resources.error ? { resourcePackError: resources.error } : {}),
      ...(resources.models && resourceIssues.length ? { resourcePackIssues: resourceIssues.map(reason => ({ file: resources.file, reason })) } : {}),
      ...(packTexts?.issues.length ? { resourcePackTextIssues: packTexts.issues.map(reason => ({ file: resources.file, reason })) } : {}),
      ...(generatedStructures.length ? { generatedStructures } : {}),
      ...(generatedStructures.length && templates ? {generatedStructureIssues: templates.generatedIssues} : {}),
      datapacks: datapacks.report,
      ...(displayCommands.length ? {displayCommands} : {}),
      ...(placedItems ? { placedItems } : {}),
      ...(blockIssues.length ? { savedBlocks: blockIssues } : {}),
      ...(commands ? { commands } : {}),
    };
    if (worldLines) markReferences(report, { datapacks: datapackData, functionSites: datapacks.functionSites, worldLines, issueTags: placed.issueTags });
    return report;
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
    if (mappingsWork) rmSync(mappingsWork, { recursive: true, force: true });
  }
}
