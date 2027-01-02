// ConvertReport の全分野からの警告の収集と重大度の判定。
import { bossbarDisplayLoss, damageCauseLoss, damageTypeLoss, forceloadAreaLoss, forceloadClearLoss, glowingDisplayLoss, isAcceptedGameRule, isItemLoss, losesAdventureUse, losesItemEffect, scoreSettingLosses, spectateViewLoss, uuidHolderLoss } from "@je2be/core";
import { losesSavedAdventureUse } from "../placed-dropped-items.ts";
import type { ChainHazard, HazardSite } from "../chain-hazards.ts";
import type { ConvertReport } from "../convert.ts";
import type { PlacedItemIssue } from "../placed-items.ts";
import {
  CMD_DISPLAY_MODEL, CMD_INVALID, CMD_REWRITE_CHANGED, functionDirectoryRule,
  GENERATED_STRUCTURE_RULES, HAZARD_RULES, ITEM_CONTAINER_LOCK, ITEM_RULES, LOAD_BLOCK_RULES, omittedRule,
  recipeRule, runtimeCommandRule, runtimeRule, SAVED_BLOCK_RULES, SCORE_CRAFTED_RULES, SCORE_OBJECTIVE_RULES, SCORE_TEAM_MEMBER_MISSING, SCORE_TEAM_UNSUPPORTED,
  SCORE_JUMP_INPUT, SCORE_TRIGGER_INPUT, skippedBlockRule, TIER3_BEDROCK, TIER3_REJECTED, rewriteWarningRule,
  WORLD_BORDER_UNSUPPORTED, WORLD_BOSSBAR_DISPLAY, WORLD_BOSSBAR_PLAYERS, WORLD_BOSSBAR_UNREADABLE, WORLD_SCHEDULE_MISSING, WORLD_SCHEDULE_OMITTED, WORLD_SCHEDULE_UNREADABLE, WORLD_CUSTOM_DIMENSION, WORLD_DIFFICULTY_LOCK_UNSUPPORTED, WORLD_SPAWN_DIMENSION, WORLD_SPAWN_RAISED,
  WORLD_GENERATED_STRUCTURES, WORLD_RESOURCE_PACK, WORLD_RESOURCE_PACK_MODEL, WORLD_RESOURCE_PACK_TEXT, WORLD_RESOURCE_PACK_UNREADABLE,
} from "./fixed-rules.ts";
import { ATTRIBUTE_LOSS, classifyReason, RECIPE_TAKE } from "./reason-rules.ts";
import { craftedDetail, criterionLabel } from "./used-loss.ts";
import { warningEffect, type EffectSource } from "./effects.ts";
import { FUNCTION_DIRECTORY, reportSite, UNDECIDED } from "./text.ts";
import type { References } from "../warning-references.ts";
import type { FixedRule, ReportWarning, WarningArea, WarningSeverity } from "./types.ts";

const hazardSite = (s: HazardSite): string => [
  s.dimension && s.pos ? reportSite(s.dimension, s.pos) : undefined,
  s.function ? `関数 ${s.function}` : undefined,
].filter(Boolean).join(" の ");

/** 警告の「どこが」。関係する箇所は数が多くなり得るので 3 箇所まで書く。 */
function hazardWhere(h: ChainHazard): string {
  const related = h.related ?? [];
  const shown = related.slice(0, 3).map(hazardSite).join("、");
  const more = related.length > 3 ? ` ほか ${related.length - 3} 箇所` : "";
  return `${hazardSite(h.at)}${h.state ? `（${h.state}）` : ""}${related.length ? `／関係: ${shown}${more}` : ""}`;
}

/** 置かれたアイテムの「どこが」。容器の種類、スロット、入れ子の外側の容器アイテム */
function itemWhere({ dimension, pos, container, slots, within }: PlacedItemIssue): string {
  const slot = slots ? ` スロット ${slots.join("・")}` : "";
  return `${reportSite(dimension, pos)} の ${container}${slot}${within ? ` の ${within.join(" の ")} の中` : ""}`;
}

/** 召喚の NBT のキーの省略・近似。チェーンをランタイムで実行しても残る差なので注意として出す */
const SUMMON_NBT_KEY = /^summon NBT (未対応|近似)キー:/;

/** 表示エンティティの見た目の近似・未実装。召喚をランタイムで実行しても残る差なので注意として出す（#714） */
const DISPLAY_APPEARANCE = /^display: /;
/** ランタイムで動かしても残るアイテムの差（#895） */
const ITEM_APPEARANCE_NOTE = /^アイテムの見た目: /, ITEM_EFFECT_NOTE = /^アイテムの効果: /;

/** ConvertReport の全項目を警告の一覧にする。 */
export function collectWarnings(report: ConvertReport): ReportWarning[] {
  const warnings: ReportWarning[] = [];
  const add = (area: WarningArea, severity: WarningSeverity, where: string, reason: string, what?: string, fixed?: FixedRule, { detail = reason, references, lineReferences, ...source }: EffectSource & { detail?: string; references?: References | undefined; /** 行の結果を使う行（#2108）。見た目だけの警告には使わない */ lineReferences?: References | undefined } = {}) => {
    const classified = fixed ? { remedy: UNDECIDED, ...fixed } : classifyReason(area, reason);
    // 情報は処理の記録で、作者が直すものではない。
    if (classified && severity === "info") classified.remedy = "不要";
    const warning: ReportWarning = {
      code: classified?.code ?? "UNCLASSIFIED", severity, area, where,
      ...(what === undefined ? {} : { what }),
      message: classified?.message ?? "分類していない理由（変換器の不具合として報告してください）",
      remedy: classified?.remedy ?? UNDECIDED,
      ...(detail ? { detail } : {}),
    };
    const effect = warningEffect(warning, source), used = effect.effect ? references : severity === "action" ? lineReferences ?? references : references ?? lineReferences;
    warnings.push({ ...warning, ...effect, ...(used && severity !== "info" && { references: used }) });
  };
  const commands = report.commands;
  if (commands) {
    const runtimeBlocks = new Set<string>();
    for (const chain of commands.chains) if (chain.status === "runtime") for (const pos of chain.blocks) runtimeBlocks.add(reportSite(chain.head.dimension, pos));
    for (const block of commands.commandBlocks) {
      const where = reportSite(block.dimension, block.pos);
      // チェーンごとランタイムで動くブロックでは、BE コマンドへの書き換えの結果を使わない。
      const runtime = runtimeBlocks.has(where);
      if (block.status === "invalid") {
        add("command_block", runtime ? "info" : "action", where, block.error ?? "", block.java, CMD_INVALID);
      }
      const signRuntime = runtime && block.issues.some(entry => entry.message === "看板の文の配置にはランタイムが必要");
      for (const issue of block.issues) {
        // 召喚の NBT の近似で変わるのは召喚した個体で、行の結果ではない
        const used = { effectOnly: block.effectOnly, references: block.references, ...(!SUMMON_NBT_KEY.test(issue.message) && { lineReferences: block.lineReferences }) };
        const severity = isAcceptedGameRule(issue.message) || runtime && ([bossbarDisplayLoss, ...scoreSettingLosses, uuidHolderLoss, spectateViewLoss, glowingDisplayLoss, forceloadAreaLoss, forceloadClearLoss].includes(issue.message) || ATTRIBUTE_LOSS.test(issue.message) || issue.message.startsWith(damageCauseLoss) || issue.message.startsWith(damageTypeLoss)) ? "caution" : ITEM_EFFECT_NOTE.test(issue.message) || losesAdventureUse(issue.message) ? "action" : ITEM_APPEARANCE_NOTE.test(issue.message) || SUMMON_NBT_KEY.test(issue.message) || issue.message.startsWith("mannequin ") || DISPLAY_APPEARANCE.test(issue.message) || RECIPE_TAKE.test(issue.message) ? "caution" : runtime && !signRuntime ? "info" : issue.severity === "warning" ? "caution" : runtime ? "info" : "action";
        if (issue.severity === "warning") add("command_block", severity, where, issue.message, block.java, rewriteWarningRule(issue.message, "command_block") ?? CMD_REWRITE_CHANGED, used);
        else add("command_block", severity, where, issue.message, block.java, undefined, used);
      }
    }
    const effectAt = new Map(commands.commandBlocks.map(block => [reportSite(block.dimension, block.pos), block.effectOnly]));
    const referencesAt = new Map(commands.commandBlocks.map(({ dimension, pos, references, lineReferences }) => [reportSite(dimension, pos), { references, lineReferences }]));
    /** 動かないチェーンの全ブロックが粒子・音だけなら、その 1 つ（粒子を優先） */
    const chainEffect = ({ head, blocks }: typeof commands.chains[number]) => {
      const shown = blocks.map(pos => effectAt.get(reportSite(head.dimension, pos)));
      return shown.includes(undefined) ? undefined : shown.find(effect => effect?.command === "particle") ?? shown[0];
    };
    const javaAt = new Map(commands.commandBlocks.map(block => [reportSite(block.dimension, block.pos), block.java]));
    for (const chain of commands.chains) {
      if (chain.status === "native") continue;
      const head = reportSite(chain.head.dimension, chain.head.pos);
      const at = chain.at ? reportSite(chain.at.dimension, chain.at.pos) : head;
      const where = (chain.blocks.length > 1 ? `${head} から ${chain.blocks.length} 個のチェーン` : head) + (at === head ? "" : `（該当: ${at}）`);
      if (chain.status === "runtime") add("chain", "info", where, chain.deferred ? chain.reason : "", javaAt.get(at), runtimeRule(chain));
      else add("chain", "action", where, chain.reason, javaAt.get(at), undefined, { effectOnly: chainEffect(chain), ...referencesAt.get(at), lineReferences: chain.lineReferences });
      // 実行できないブロックだけを失敗させ、残りのブロックは動かす（#747）
      for (const open of chain.unresolved ?? []) {
        const block = reportSite(open.at.dimension, open.at.pos);
        add("chain", isItemLoss(open.reason) && !losesItemEffect(open.reason) ? "caution" : "action", `${head} から ${chain.blocks.length} 個のチェーン（該当: ${block}）`, open.reason, javaAt.get(block), undefined, { effectOnly: effectAt.get(block), ...referencesAt.get(block) });
      }
      for (const skip of chain.skipped ?? []) {
        const block = reportSite(skip.at.dimension, skip.at.pos);
        add("chain", "action", `${head} から ${chain.blocks.length} 個のチェーン（該当: ${block}）`, skip.reason, javaAt.get(block), skippedBlockRule(skip.reason), { effectOnly: effectAt.get(block), ...referencesAt.get(block) });
      }
    }
    for (const hazard of commands.hazards ?? []) {
      const rule = HAZARD_RULES[hazard.kind];
      add(hazard.kind === "command_block_write" ? "command_block" : "chain", rule.severity, hazardWhere(hazard), hazard.reason, hazard.at.command, rule);
    }
  }
  for (const sign of commands?.signs ?? []) {
    for (const issue of sign.issues) {
      const severity = /^allow_op_features|権限レベル2を超える/.test(issue) ? "info" : sign.status === "skipped" ? "action" : "caution";
      add("sign", severity, reportSite(sign.dimension, sign.pos), issue);
    }
  }
  for (const issue of [...report.placedItems?.issues ?? [], ...report.entities.frameItems?.issues ?? []]) {
    const { severity, ...rule } = ITEM_RULES[issue.kind];
    add("item", severity, itemWhere(issue), "", `${issue.item} の ${issue.fields.join("、")}`, rule, issue.kind === "dropped" || issue.kind === "unverified" ? { itemFields: issue.fields } : {});
  }
  for (const lock of commands?.containerLocks ?? []) {
    add("item", "action", `${reportSite(lock.dimension, lock.pos)} の ${lock.container}`, "", lock.reason, ITEM_CONTAINER_LOCK);
  }
  for (const { kind, dimension, pos, block, detail } of report.savedBlocks ?? []) {
    const { severity, ...rule } = SAVED_BLOCK_RULES[kind];
    add("item", severity, `${reportSite(dimension, pos)} の ${block}`, "", detail, rule);
  }
  for (const issue of commands?.loadBlocks ?? []) {
    const { severity, ...rule } = LOAD_BLOCK_RULES[issue.kind];
    add("world_file", severity, issue.where, issue.reason, issue.subject, rule);
  }
  for (const d of report.displayCommands ?? []) add(d.area, "caution", d.where, d.reason, d.command, CMD_DISPLAY_MODEL, { references: d.references });
  for (const d of report.datapacks.diagnostics) {
    const range = d.start !== undefined && d.end !== undefined ? `（${d.start + 1}〜${d.end} 文字目）` : "";
    add("datapack", d.reason === "pack filter vanilla advancements" ? "info" : ["pack filter vanilla recipes", "called function missing", "function not loaded by Java", "function call refused by Java", "sign text approximated", "container NBT approximated", "advancement trigger approximated", "recipe result approximated", "advancement item components approximated", "score display approximated", "score criterion approximated", "bossbar display approximated", "spectator view approximated", "glowing not shown", "attribute without effect", "damage cause approximated", "damage type approximated", "advancement damage approximated", "copper golem stop approximated", "summon NBT approximated", "selector boat unchecked", "selector frame unchecked", "dropped item replaced", "dropped item NBT partial", "frame item type limited", "mannequin NBT approximated", "item appearance approximated", "custom dimension condition never matches", "game rule without effect", "game rule approximated", "native rewrite changed", "vanilla loot table override limited", "recipe overlap unchecked"].includes(d.reason) || RECIPE_TAKE.test(d.error ?? "") ? "caution" : "action", `${d.pack}${d.path ? ` ${d.path}` : ""}${range}`, d.reason, d.command,
      d.reason === "native rewrite changed" ? rewriteWarningRule(d.error ?? "", "datapack")
        : d.reason === "runtime command unsupported" ? runtimeCommandRule(d.error)
        : d.reason === "native rewrite unsupported" ? recipeRule(d.error) : undefined,
      // ディメンションの条件の行は失敗しないが、if なら何も出ない。どちらとも決めない。
      { references: d.references, ...(d.reason !== "summon NBT approximated" && { lineReferences: d.lineReferences }), ...(d.error ? { detail: d.error } : {}), ...(d.reason === "custom dimension condition never matches" ? {} : { effectOnly: d.effectOnly }) });
  }
  for (const dir of report.datapacks.omitted) {
    add("datapack", "caution", "有効なデータパック全体", "", `data/<名前空間>/${dir}/`, FUNCTION_DIRECTORY.test(dir)
      ? functionDirectoryRule(dir)
      : omittedRule(dir));
  }
  const entity = (e: ReportEntity): string => e.pos ? reportSite(e.dimension, [e.pos.x, e.pos.y, e.pos.z]) : `${e.dimension}（位置不明）`;
  const label = (e: ReportEntity, field?: string): string => `${e.type}${e.uuid ? `（UUID ${e.uuid}）` : ""}${field ? ` の ${field}` : ""}`;
  for (const e of report.entities.skipped) add("entity", "action", entity(e), e.reason, label(e), undefined, { references: e.references });
  for (const e of report.entities.fields) add("entity", losesSavedAdventureUse(e.reason) ? "action" : "caution", entity(e), e.reason, label(e, e.field), undefined, { field: e.field, references: e.references });
  for (const s of report.scores.skipped) add("score", "caution", `スコア ${s.objective}`, s.reason, `参加者 ${s.participant}`, undefined, { references: s.references });
  const readers = new Map(report.scores.references?.map(({ objective, ...references }) => [objective, references]));
  for (const { objective, kind, value } of report.scores.unsupported ?? []) {
    const { severity, ...rule } = SCORE_OBJECTIVE_RULES[kind];
    add("score", severity, `スコア ${objective}`, "", kind !== "render_type" ? criterionLabel(value) : `描画の種類 ${value}`, rule, { references: readers.get(objective) });
  }
  for (const route of report.craftedRoutes ?? []) {
    const { severity, ...rule } = SCORE_CRAFTED_RULES[route.counted ? "partly" : "never"];
    add("score", severity, `判定基準 minecraft.crafted:${route.item === undefined ? "<マクロ>" : `minecraft.${route.item}`}`, "", craftedDetail(route), rule);
  }
  for (const objective of report.scores.triggers ?? []) add("score", "caution", `スコア ${objective}`, "", `/trigger ${objective}`, SCORE_TRIGGER_INPUT, { references: readers.get(objective) });
  for (const objective of report.scores.jumps ?? []) add("score", "caution", `スコア ${objective}`, "", criterionLabel("minecraft.custom:minecraft.jump"), SCORE_JUMP_INPUT, { references: readers.get(objective) });
  for (const team of report.scores.teams ?? []) {
    const what = [`メンバー ${team.members}`, ...Object.entries(team.options).map(([key, value]) => `${key}=${value}`)].join("、");
    // Java 26.x は既定から変えた設定だけを保存する。設定がなければ、所属のほかに失われるものはない。
    if (Object.keys(team.options).length) add("score", "action", `チーム ${team.name}`, "", what, SCORE_TEAM_UNSUPPORTED);
    if (team.missing) add("score", "caution", `チーム ${team.name}`, "", `メンバー ${team.members} のうち ${team.missing}`, SCORE_TEAM_MEMBER_MISSING);
  }
  const gameRules = report.gameRules;
  if (gameRules) for (const issue of gameRules.issues) {
    add("game_rule", issue.severity, gameRules.source, "", `${issue.name} = ${issue.value}`, {
      code: issue.code, message: issue.reason,
    });
  }
  if (report.difficultyLock) {
    add("world_setting", "caution", report.difficultyLock.source, "", "難易度ロック", WORLD_DIFFICULTY_LOCK_UNSUPPORTED);
  }
  if (report.raisedSpawn) {
    const { source, pos, y } = report.raisedSpawn;
    add("world_setting", "info", source, "", `初期スポーン (${pos.join(", ")}) の y を ${y} に変更`, WORLD_SPAWN_RAISED);
  }
  if (report.foreignSpawn) {
    const { source, dimension, pos } = report.foreignSpawn;
    add("world_setting", "action", source, "", `${dimension} の初期スポーン${pos ? ` (${pos.join(", ")})` : ""}`, WORLD_SPAWN_DIMENSION);
  }
  for (const { dimension, source, size, centerX, centerZ, lerpTarget, lerpTime } of report.worldBorders ?? []) {
    const moving = lerpTime > 0 && lerpTarget !== size ? `、直径 ${lerpTarget} へ変化中` : "";
    add("world_setting", "action", source, "", `${dimension ?? "全ディメンション"} のワールドボーダー（直径 ${size}、中心 (${centerX}, ${centerZ})${moving}）`, WORLD_BORDER_UNSUPPORTED);
  }
  if (report.bossbars) {
    const { source, restored, errors } = report.bossbars;
    for (const { id, players } of restored) {
      add("world_setting", "caution", source, "", `ボスバー ${id}`, WORLD_BOSSBAR_DISPLAY);
      if (players) add("world_setting", "caution", source, "", `ボスバー ${id} の登録プレイヤー ${players} 人`, WORLD_BOSSBAR_PLAYERS);
    }
    for (const { id, reason } of errors) add("world_setting", "action", source, reason, id && `ボスバー ${id}`, WORLD_BOSSBAR_UNREADABLE);
  }
  if (report.schedules) {
    const { source, uncallable, errors } = report.schedules;
    for (const { target, ticks, omitted } of uncallable) {
      add("world_setting", omitted ? "action" : "caution", source, "", `${target} の予約（残り ${ticks} tick）`, omitted ? WORLD_SCHEDULE_OMITTED : WORLD_SCHEDULE_MISSING);
    }
    for (const { target, reason } of errors) add("world_setting", "action", source, reason, target && `${target} の予約`, WORLD_SCHEDULE_UNREADABLE);
  }
  for (const s of report.storage.errors) add("storage", "action", `storage ${s.source}`, s.reason);
  for (const { dimension, regionFiles, entityFiles } of report.customDimensions ?? []) {
    add("dimension", "action", dimension, "", `地形の領域ファイル ${regionFiles} 個、エンティティの領域ファイル ${entityFiles} 個`, WORLD_CUSTOM_DIMENSION);
  }
  for (const { file, bytes } of report.resourcePacks ?? []) {
    add("world_file", "action", file, "", `同梱リソースパック（${bytes} バイト）`, WORLD_RESOURCE_PACK);
  }
  if (report.resourcePackError) add("world_file", "action", report.resourcePackError.file, report.resourcePackError.reason, undefined, WORLD_RESOURCE_PACK_UNREADABLE);
  for (const { file, reason } of report.resourcePackIssues ?? []) add("world_file", "caution", file, reason, undefined, WORLD_RESOURCE_PACK_MODEL);
  for (const { file, reason } of report.resourcePackTextIssues ?? []) add("world_file", "caution", file, reason, undefined, WORLD_RESOURCE_PACK_TEXT);
  if (report.generatedStructureIssues === undefined) {
    for (const { directory, files } of report.generatedStructures ?? []) {
      add("world_file", "action", `${directory}/`, "", `構造物ファイル（.nbt）${files.length} 個`, WORLD_GENERATED_STRUCTURES);
    }
  }
  for (const {path, id, kind, reason} of report.generatedStructureIssues ?? []) {
    add("world_file", kind === "skipped" ? "action" : "caution", path, reason, id, GENERATED_STRUCTURE_RULES[kind]);
  }
  for (const {dimension, count, min, max, reason} of report.savedForceload?.omitted ?? []) {
    const where = `${dimension} のチャンク範囲 (${min.x}, ${min.z})〜(${max.x}, ${max.z})`;
    add("forceload", "action", where, reason, `保存済み forceload ${count} チャンク`);
  }
  for (const {dimension, file, reason} of report.savedForceload?.errors ?? []) {
    add("forceload", "action", dimension, reason, file);
  }
  for (const entry of report.rewrites ?? []) if (entry.status === "unsupported") {
    add("rewrite", "action", entry.id, entry.reason, undefined, TIER3_REJECTED);
  } else for (const target of entry.target?.kind === "composite" ? entry.target.targets : [entry.target]) {
    if (target?.kind === "bedrock") add("rewrite", "caution", entry.id, "", [target.script, ...target.functions].join(" "), TIER3_BEDROCK);
  }
  return warnings;
}

type ReportEntity = ConvertReport["entities"]["skipped"][number];
