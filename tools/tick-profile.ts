// 変換したワールド 1 本の tick の内訳を測る（#1443、docs/smoke-corpus.md「tick の内訳」）。
//
//   npm run profile:tick -- --input <配布ZIP> --out <新しいディレクトリ> [--runs 3] [--ticks 100] [--modes plain,lines,calls,capacity] [--retries 2]
//   npm run profile:tick -- --input <配布ZIP> --out … --modes unchanged   前の tick と同じ状態を読んだ行（#1518）
//   npm run profile:tick -- --input <配布ZIP> --out … --modes plain,skip,skipTimed,skipCheck   何も変えない行を飛ばさないとき（plain）と、製品のまま飛ばすとき（skip。#1593・#1881）
//   npm run profile:tick -- --input <配布ZIP> --out … --modes plain,interpreted   既定のクロージャと、解釈に戻したとき（#1627・#1718）
//   npm run profile:tick -- --converted <…> --out … --modes plain,heavy --ticks 400   50 ms を超えた tick だけの内訳（#1833）
//   npm run profile:tick -- --converted <…> --out … --modes play,playSkip --actions <操作の手順> --sections 始め:1,前半:13,後半:200   操作の間（#1836）
//   npm run profile:tick -- --converted <変換済みワールドのディレクトリ> --out …
//
// 変換は 1 回だけ行い、計測の種類ごとに BDS を起動し直す。calls・capacity・skipCheck は 1 回ずつ、
// ほかはプレイヤーなし・ありを交互に --runs 回ずつ。計測以外のプロセスの CPU 時間が多かった回は --retries 回まで測り直す（#1560）。
// play・playSkip・playSkipTimed はプレイヤーありの 1 回だけで、測り直さない。手順が 1,000 件を超えるときは --actions を分けて何度も書く。
// 出力は作品の関数名を含むため、リポジトリに入れない。
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { ActionSection, HeavyTicks, LineTotals, PlaySection, PlayerAction, ProfileMode, SkippedLines, TickLines, TickProfile, UnchangedLines } from "../packages/bridge/src/probe-contract.ts";
import { paths, repoRoot } from "../packages/bridge/src/paths.ts";
import { DirLock } from "../packages/bridge/src/resources.ts";
import { acquireServerTestLock } from "../packages/bridge/src/server-test-lock.ts";
import { parseActions } from "./handoff-actions.ts";
import { memoryCell, memoryShort, LOW_MEMORY_MB } from "./low-memory.ts";
import { otherCores, OVERLAP_CORES, remeasure, type OtherCpu } from "./other-cpu.ts";
import { convert, observe, prepareBedrockDir, type Observation, type Profiled } from "./smoke-corpus.ts";

export interface ProfileRun { mode: ProfileMode; player: boolean; round: number; load: string; observation: Observation & Profiled;
  /** 測り直しの上限まで、ほかのプロセスの CPU 時間がしきい値を超えた（#1560） */
  overlapped: boolean;
  /** 起動から観測の終わりまでに、空きメモリがしきい値を下回ったか、OOM killer が動いた（#1931）。最小値は observation.memory */
  memoryShort: boolean;
  /** 採らなかった回も含む、測った順の CPU 時間。測れなかった回は null */
  attempts: (OtherCpu | null)[] }
const modes: readonly ProfileMode[] = ["plain", "lines", "calls", "capacity"], knownModes: readonly ProfileMode[] = [...modes, "unchanged", "skip", "skipTimed", "skipCheck", "interpreted", "heavy", "play", "playSkip", "playSkipTimed"];
/** Measured once: their numbers are counts. */
const onceModes: ReadonlySet<ProfileMode> = new Set(["calls", "capacity", "skipCheck", "play", "playSkip", "playSkipTimed"]);
const playModes: ReadonlySet<ProfileMode> = new Set(["play", "playSkip", "playSkipTimed"]);

/** `name:first step` with the first step counted from 1. The first section starts with the first step. */
export function parseSections(text: string, steps: number): ActionSection[] {
  const sections = text.split(",").map(part => ({ name: part.slice(0, Math.max(0, part.lastIndexOf(":"))), from: Number(part.slice(part.lastIndexOf(":") + 1)) - 1 }));
  if (sections[0]!.from !== 0 || sections.some(({ name, from }, i) => !name || !Number.isInteger(from) || from >= steps || (i > 0 && from <= sections[i - 1]!.from))) {
    throw new Error("--sections は <名前>:<最初の手順の番号> を「,」でつなぎ、1 から始めて増える順に書いてください");
  }
  return sections;
}

/** Sums per tick by part, and by function: the parts of every function add up to runTick. */
export function splitLines(lines: TickLines, ticks: number) {
  const parts = new Map<string, [ms: number, calls: number]>(), functions = new Map<string, { total: number; core: number }>();
  for (const [key, [ms, calls]] of Object.entries(lines)) {
    const at = key.indexOf(" "), name = key.slice(0, at), part = key.slice(at + 1);
    const sum = parts.get(part) ?? [0, 0];
    parts.set(part, [sum[0] + ms / ticks, sum[1] + calls / ticks]);
    const fn = functions.get(name) ?? { total: 0, core: 0 };
    functions.set(name, { total: fn.total + ms / ticks, core: fn.core + (part === "core" ? ms / ticks : 0) });
  }
  return { parts, functions };
}

const range = (values: number[], digits = 1) => {
  const low = Math.min(...values).toFixed(digits), high = Math.max(...values).toFixed(digits);
  return low === high ? low : `${low}〜${high}`;
};
const cpuCell = (other: OtherCpu | null | undefined) => other ? `${(other.cpuMs / 1000).toFixed(1)} s（${otherCores(other).toFixed(2)}）` : "—";
const label = (player: boolean) => player ? "あり" : "なし";

const timedMean = ({ timed }: UnchangedLines) => (timed.outside + Object.values(timed.strict).reduce((n, [, ms]) => n + ms, 0)) / timed.ticks;

/** Lines that read the same state as one tick before (#1518). One column for each run. */
export function unchangedMarkdown(name: string, runs: readonly UnchangedLines[]): string[] {
  if (!runs.length) return [];
  const own = ([, ...ms]: LineTotals[string]) => ms.reduce((n, one) => n + one, 0);
  const total = (run: UnchangedLines) => (run.outside.reduce((n, one) => n + one, 0) + Object.values(run.strict).reduce((n, one) => n + own(one), 0)) / run.ticks;
  const table = (title: string, pick: (run: UnchangedLines) => LineTotals, limit = Infinity) => {
    const mean = (key: string) => runs.reduce((n, run) => n + own(pick(run)[key] ?? [0, 0, 0, 0]) / run.ticks, 0);
    const keys = [...new Set(runs.flatMap(run => Object.keys(pick(run))))].sort((a, b) => mean(b) - mean(a)).slice(0, limit);
    const cells = (key: string, value: (entry: LineTotals[string], run: UnchangedLines) => number, digits: number) => range(runs.map(run => value(pick(run)[key] ?? [0, 0, 0, 0], run)), digits);
    return ["", `### ${title}`, "", "| 区分 | 行 | ms | runTick に占める % | 解釈 | 読み取り | 書き込み |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
      ...keys.map(key => `| ${key} | ${cells(key, (e, run) => e[0] / run.ticks, 1)} | ${cells(key, (e, run) => own(e) / run.ticks, 2)} | ${cells(key, (e, run) => own(e) / run.ticks / total(run) * 100, 1)} | ${([1, 2, 3] as const).map(i => cells(key, (e, run) => e[i] / run.ticks, 2)).join(" | ")} |`)];
  };
  return ["", `## 前の tick と同じ状態を読んだ行（プレイヤー${name}、1 tick の平均、計測自身の時間を除く）`, "",
    `- 計測自身を除いた runTick：${range(runs.map(total))} ms。計測自身：${range(runs.map(run => run.probeMs / run.ticks))} ms`,
    `- 行：${range(runs.map(run => run.lines / run.ticks))}。行の外：${range(runs.map(run => run.outside.reduce((n, one) => n + one, 0) / run.ticks), 2)} ms`,
    ...(["厳しい", "緩い", "書き込みなしの"] as const).map((level, i) => `- 呼び出した先まで全部「same none」の行：${level}数え方で ${range(runs.map(run => run.subtree[i]! / run.ticks), 2)} ms`),
    "", "### 記録を止めた後の計時を、行ごとの区分で分けたもの（割合はこれを使う）", "",
    `runTick の中央値 ${range(runs.map(run => run.timed.median))} ms、平均 ${range(runs.map(timedMean))} ms（各 ${range(runs.map(run => run.timed.ticks), 0)} tick）。`,
    "", "| 数え方 | 区分 | 行 | ms | runTick に占める % |", "| --- | --- | ---: | ---: | ---: |",
    ...([["厳しい", "strict"], ["緩い", "loose"], ["書き込みなし", "kept"]] as const).flatMap(([title, level], index) => [
      ...[...new Set(runs.flatMap(run => Object.keys(run.timed[level])))].sort((a, b) => (runs[0]!.timed[level][b]?.[1] ?? 0) - (runs[0]!.timed[level][a]?.[1] ?? 0)).map(key => {
        const entries = runs.map(run => (run.timed[level][key] ?? [0, 0]).map(n => n / run.timed.ticks) as [number, number]);
        return `| ${title} | ${key} | ${range(entries.map(e => e[0]))} | ${range(entries.map(e => e[1]), 2)} | ${range(entries.map((e, i) => e[1] / timedMean(runs[i]!) * 100))} |`;
      }),
      `| ${title} | 呼び出した先まで全部 same none | | ${range(runs.map(run => run.timed.tree[index]! / run.timed.ticks), 2)} | ${range(runs.map(run => run.timed.tree[index]! / run.timed.ticks / timedMean(run) * 100))} |`,
    ]),
    ...table("厳しい数え方（読んだ値がすべて同じ）", run => run.strict), ...table("緩い数え方（セレクターは選んだ結果が同じ）", run => run.loose),
    ...table("書き込みなしの数え方（読んだ物が、前回の実行から一度も書かれていない）", run => run.kept), ...table("値は戻ったが書き込まれていた物", run => run.touchedBy),
    ...table("変わった読み取り（最初の違い）", run => run.changedBy), ...table("同じ状態を読んで結果が違った行", run => run.diverged),
    ...table("コマンド別（厳しい数え方）", run => run.commands, 25), ...table("関数別", run => run.functions, 40),
    "", "| 読んだ物の種類 | 1 tick に別々の物 |", "| --- | ---: |",
    ...[...new Set(runs.flatMap(run => Object.keys(run.reads)))].sort().map(kind => `| ${kind} | ${range(runs.map(run => (run.reads[kind] ?? 0) / run.ticks))} |`),
    "", "| 変化を調べる操作（計測窓の後） | µs |", "| --- | ---: |",
    ...Object.keys(runs[0]!.checks ?? {}).map(key => `| ${key} | ${range(runs.map(run => run.checks?.[key] ?? 0), 2)} |`)];
}

/** Lines left out (#1593): counts per tick of the window, for each run. */
export function skippedMarkdown(mode: ProfileMode, name: string, runs: readonly SkippedLines[]): string[] {
  if (!runs.length) return [];
  const flat = ({counts}: SkippedLines): Record<string, number> => Object.fromEntries(Object.entries(counts).flatMap(([key, value]): [string, number][] => typeof value === "number" ? [[key, value]]
    : Object.entries(value as Record<string, number>).map(([part, n]) => [`${key} ${part}`, n])));
  const all = runs.map(flat), ends = new Set(["ticks", "kept", "valid", "cells", "links", "mismatches"]);
  const keys = [...new Set(all.flatMap(run => Object.keys(run)))], steps = [...new Set(runs.flatMap(run => Object.keys(run.steps ?? {})))];
  return ["", `## 何も変えない行を飛ばす（${mode}、プレイヤー${name}、1 tick の平均。${[...ends].join("・")} は合計か窓の終わりの数）`, "", "| 数 | 値 |", "| --- | ---: |",
    ...keys.map(key => `| ${key} | ${range(all.map(run => (run[key] ?? 0) / (ends.has(key) ? 1 : run.ticks!)), key.startsWith("ms ") ? 2 : 1)} |`),
    "", "| 1 回の費用（計測窓の後） | µs |", "| --- | ---: |", ...steps.map(key => `| ${key} | ${range(runs.map(run => run.steps?.[key] ?? 0), 2)} |`),
    ...runs.flatMap(run => run.mismatches.map(text => `- 違った行：${text}`))];
}

type Breakdown = { ticks: number; total: number; sums: Record<"parts" | "forms" | "functions", Map<string, number[]>> };
/** One tick on average: ms, calls, interpretation, reads and the rest, writes. */
function breakdown(lines: TickLines, shapes: Record<string, string>, ticks: number, total: number): Breakdown {
  const sums: Breakdown["sums"] = { parts: new Map(), forms: new Map(), functions: new Map() };
  const add = (map: Map<string, number[]>, key: string, values: number[]) => map.set(key, (map.get(key) ?? [0, 0, 0, 0, 0]).map((n, i) => n + values[i]! / ticks));
  for (const [key, [ms, calls]] of Object.entries(lines)) {
    const at = key.indexOf(" "), line = key.slice(0, at), part = key.slice(at + 1), core = part.startsWith("core");
    const write = /^(?:project|host:(?:runNative|write|edit|summon|settle))/.test(part);
    const own = [ms, part === "core" ? calls : 0, core ? ms : 0, core || write ? 0 : ms, write ? ms : 0];
    add(sums.parts, part, [ms, calls, 0, 0, 0]);
    add(sums.forms, shapes[line] ?? "（行の外）", own);
    add(sums.functions, line.slice(0, Math.max(0, line.lastIndexOf(":"))) || "（行の外）", own);
  }
  return { ticks, total, sums };
}
/** The heaviest parts, forms of lines and functions. One column for each run. */
function breakdownTables(of: readonly Breakdown[]): string[] {
  const table = (kind: keyof Breakdown["sums"], limit: number) => {
    const at = (key: string, i: number) => of.map(one => one.sums[kind].get(key)?.[i] ?? 0), mean = (key: string) => at(key, 0).reduce((n, ms) => n + ms, 0);
    const keys = [...new Set(of.flatMap(one => [...one.sums[kind].keys()]))].sort((a, b) => mean(b) - mean(a)).slice(0, limit);
    return keys.map(key => `| ${key.replaceAll("|", "\\|")} | ${range(at(key, 0))} | ${range(at(key, 0).map((ms, i) => ms * of[i]!.ticks / of[i]!.total * 100))} | ${(kind === "parts" ? [1] : [1, 2, 3, 4]).map(i => range(at(key, i))).join(" | ")} |`);
  };
  const lineHead = ["| 行の形 | ms | % | 始まり・再開 | 解釈 | 読み取りほか | 書き込み |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"];
  return ["", "| 部分 | ms | % | 回 |", "| --- | ---: | ---: | ---: |", ...table("parts", 30), "", ...lineHead, ...table("forms", 40), "", ...lineHead.map(row => row.replace("行の形", "関数")), ...table("functions", 25)];
}

/** The ticks of the operations, by section (#1836). */
export function playMarkdown({ mode, observation: { profile, sectionCpu } }: ProfileRun): string[] {
  if (!profile?.play) return [];
  const { sections, shapes, peak } = profile.play, sum = (values: readonly number[]) => values.reduce((n, ms) => n + ms, 0);
  const row = (name: string, of: readonly PlaySection[], cpu: string) => {
    const plain = of.flatMap(one => one.plain).sort((a, b) => a - b), timed = of.flatMap(one => one.timed).sort((a, b) => a - b);
    const at = (list: readonly number[], q: number) => list[Math.max(0, Math.ceil(q * list.length) - 1)] ?? "—";
    const share = (limit: number) => plain.length ? (plain.filter(ms => ms > limit).length / plain.length * 100).toFixed(1) : "—";
    const ticks = plain.length + timed.length;
    return `| ${name} | ${ticks} | ${at(plain, 0.5)} | ${at(plain, 0.95)} | ${Math.max(0, ...plain, ...timed)} | ${plain.length ? (sum(plain) / plain.length).toFixed(1) : "—"} | ${share(37)} | ${share(50)} | ${share(peak)} | ${at(timed, 0.5)} | ${(ticks * 1000 / sum(of.map(one => one.ms))).toFixed(1)} | ${cpu} |`;
  };
  const out = ["", `## 操作の間の runTick（${mode}）`, "", "中央値・95%・平均・割合は、内訳を計時しなかった tick だけの値。最大は全部の tick。", "",
    `| 範囲 | tick | 中央値 | 95% | 最大 | 平均 | 37 ms 超 % | 50 ms 超 % | ${peak} ms 超 % | 計時した tick の中央値 | TPS | 計測以外の CPU（コア数） |`, "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...sections.map((section, i) => row(section.name, [section], sectionCpu?.[i] ? otherCores(sectionCpu[i]).toFixed(2) : "—")), row("全体", sections, "—")];
  const usual = (section: PlaySection) => section.timed.filter(ms => ms <= peak), peaks = (section: PlaySection) => section.timed.filter(ms => ms > peak);
  const merged: PlaySection = { name: "全体", ms: 0, plain: [], timed: sections.flatMap(one => one.timed), usual: {}, peaks: {}, instructions: [0, 0] };
  for (const kind of ["usual", "peaks"] as const) for (const section of sections) for (const [key, [ms, calls]] of Object.entries(section[kind])) {
    const entry = merged[kind][key] ??= [0, 0];
    entry[0] += ms; entry[1] += calls;
  }
  for (const [kind, pick, title] of [["usual", usual, `${peak} ms 以下の tick`], ["peaks", peaks, `${peak} ms を超えた tick`]] as const) for (const section of [merged, ...sections]) {
    const ticks = pick(section);
    if (ticks.length) out.push("", `### ${section.name}：${title}（${ticks.length} tick の平均、平均 ${(sum(ticks) / ticks.length).toFixed(1)} ms）`, ...breakdownTables([breakdown(section[kind], shapes, ticks.length, sum(ticks))]));
  }
  for (const { name, skipped } of sections) if (skipped) out.push(...skippedMarkdown(mode, `あり、${name}`, [{ counts: skipped, mismatches: [] }]));
  return out;
}

/** One heavy tick on average, by part, form of the line and function (#1833). One column for each run. */
export function heavyMarkdown(name: string, measured: readonly HeavyTicks[]): string[] {
  const runs = measured.filter(run => run.series.some(ms => ms > run.limit));
  if (!measured.length) return [];
  if (!runs.length) return ["", `プレイヤー${name}：${measured[0]!.limit} ms を超えた tick はなかった（${measured.length} 回）。`];
  const of = runs.map(run => {
    const slow = run.series.filter(ms => ms > run.limit), total = slow.reduce((n, ms) => n + ms, 0);
    return { ...breakdown(run.lines, run.shapes, slow.length, total), all: run.series.reduce((n, ms) => n + ms, 0), run };
  });
  return ["", `## ${runs[0]!.limit} ms を超えた tick（プレイヤー${name}、その 1 tick の平均）`, "",
    `- tick：${of.map(one => `${one.ticks} / ${one.run.series.length}`).join("、")}。runTick の合計に占める割合：${range(of.map(one => one.total / one.all * 100))} %`,
    `- 平均 ${range(of.map(one => one.total / one.ticks))} ms。コアが実行したコマンド：${range(of.map(one => one.run.instructions[0] / one.ticks), 0)}（ほかの tick は ${range(of.map(one => one.run.instructions[1] / Math.max(1, one.run.series.length - one.ticks)), 0)}）`,
...breakdownTables(of)];
}

/** Functions run as closures (#1627): what was assembled, in each run. */
export function closuresMarkdown(runs: readonly ProfileRun[]): string[] {
  const seen = runs.flatMap(({ mode, player, round, observation }) => observation.profile?.closures ? [{ name: `${mode} ${label(player)} ${round}`, ...observation.profile.closures }] : []);
  if (!seen.length) return [];
  const list = (counts: Record<string, number>) => Object.entries(counts).sort(([, a], [, b]) => b - a).map(([key, n]) => `${key} ${n}`).join("、") || "—";
  return ["", "## クロージャに組み立てた関数（計測窓の終わりまでの合計）", "", "| 種類・プレイヤー・回 | 関数 | マクロの展開 | 展開の使い回し・新規・持っている行 | 解釈からの呼び出し | 行の種類 | 行ごと解釈する理由 | 関数ごと解釈する理由 |", "| --- | ---: | ---: | --- | ---: | --- | --- | --- |",
    ...seen.map(({ name, on, assembled, expansions, macros, entered, kinds, reasons, refused }) => `| ${name}${on ? "" : "（解釈）"} | ${assembled} | ${expansions} | ${macros.reused}・${macros.made}・${macros.lines} | ${entered} | ${list(kinds)} | ${list(reasons)} | ${list(refused)} |`)];
}

export function markdown(runs: readonly ProfileRun[]): string {
  const out = ["# tick の内訳", "", "## 回ごとの時間", "", "| 種類 | プレイヤー | 回 | 計測以外の CPU 時間（コア数） | 重なり | 空きメモリ / スワップの最小（MiB） | 開始時の負荷 | runTick 中央値 / 95% / 最大 | tick の間隔の平均 − 保存までの中央値（ms） | TPS | 開始した関数 |", "| --- | --- | ---: | ---: | --- | --- | --- | --- | ---: | ---: | --- |"];
  for (const { mode, player, round, load, overlapped, memoryShort: short, attempts, observation: { stats, player: seen, otherCpu, memory } } of runs) {
    const window = stats?.window, t = stats?.runTick;
    out.push(`| ${mode} | ${label(player)}${player && !seen?.spawned ? "（入れず）" : ""} | ${round} | ${cpuCell(otherCpu)} | ${overlapped ? "**重なり**" : otherCpu ? "なし" : "—"}${attempts.length > 1 ? `（${attempts.length} 回測定）` : ""} | ${memoryCell(memory)}${short ? " **不足**" : ""} | ${load} | ${t ? `${t.median} / ${t.p95} / ${t.max}` : "—"} | ${window && stats?.withCommit?.median != null ? (window.ms / window.ticks - stats.withCommit.median).toFixed(1) : "—"} | ${window ? (window.ticks * 1000 / window.ms).toFixed(1) : "—"} | ${stats ? `${stats.started.tick} / ${stats.functions}` : "—"} |`);
  }
  const marked = runs.filter(run => run.overlapped).length;
  if (marked) out.push("", `**${marked} 回は、測り直しても計測以外の CPU 時間が ${OVERLAP_CORES} コアを超えた。ほかの作業と重なって時間が大きく出ているので、前後の比較に使わない。**`);
  const short = runs.filter(run => run.memoryShort).length;
  if (short) out.push("", `**${short} 回は、空きメモリが ${LOW_MEMORY_MB} MiB を下回ったか、OOM killer が動いた。前後の比較に使わない。**`);
  for (const player of [false, true]) {
    const split = runs.filter(run => run.mode === "lines" && run.player === player && run.observation.profile?.lines && run.observation.stats)
      .map(run => splitLines(run.observation.profile!.lines!, run.observation.stats!.runTick.ticks));
    if (!split.length) continue;
    const parts = [...new Set(split.flatMap(one => [...one.parts.keys()]))].map(name => ({ name, ms: split.map(one => one.parts.get(name)?.[0] ?? 0), calls: split.map(one => one.parts.get(name)?.[1] ?? 0) }))
      .sort((a, b) => Math.max(...b.ms) - Math.max(...a.ms));
    out.push("", `## 排他時間の内訳（プレイヤー${label(player)}、1 tick の平均）`, "", "| 部分 | ms | 回 |", "| --- | ---: | ---: |",
      ...parts.filter(({ ms, calls }) => Math.max(...ms) >= 0.05 || Math.max(...calls) >= 1).map(({ name, ms, calls }) => `| ${name} | ${range(ms, 2)} | ${range(calls)} |`),
      `| 合計 | ${range(split.map(one => [...one.parts.values()].reduce((n, [ms]) => n + ms, 0)))} | |`);
    const functions = [...new Set(split.flatMap(one => [...one.functions.keys()]))].map(name => ({ name, total: split.map(one => one.functions.get(name)?.total ?? 0), core: split.map(one => one.functions.get(name)?.core ?? 0) }))
      .sort((a, b) => Math.max(...b.total) - Math.max(...a.total)).slice(0, 15);
    out.push("", "| 関数 | ms | うち core |", "| --- | ---: | ---: |", ...functions.map(({ name, total, core }) => `| ${name} | ${range(total, 2)} | ${range(core, 2)} |`));
  }
  for (const player of [false, true]) out.push(...unchangedMarkdown(label(player), runs.flatMap(run => run.player === player && run.observation.profile?.unchanged || [])));
  for (const player of [false, true]) out.push(...heavyMarkdown(label(player), runs.flatMap(run => run.player === player && run.observation.profile?.heavy || [])));
  for (const mode of ["skip", "skipTimed", "skipCheck"] as const) for (const player of [false, true]) {
    out.push(...skippedMarkdown(mode, label(player), runs.flatMap(run => run.mode === mode && run.player === player && run.observation.profile?.skipped || [])));
  }
  for (const run of runs) out.push(...playMarkdown(run));
  out.push(...closuresMarkdown(runs));
  for (const { mode, player, observation: { profile, stats } } of runs) {
    if (mode === "calls" && profile?.host && profile.api && stats) {
      const per = (n: number) => (n / stats.runTick.ticks).toFixed(2);
      out.push("", `## 呼び出しの回数（プレイヤー${label(player)}、1 tick の平均）`, "", "| ホスト操作 | 回 | ms | 同じ tick で繰り返し | ms | うち間に変更なし | ms |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        ...Object.entries(profile.host).sort(([, a], [, b]) => b.ms - a.ms).map(([name, h]) => `| ${name}${h.changing ? "（変更）" : ""} | ${per(h.calls)} | ${per(h.ms)} | ${per(h.repeated)} | ${per(h.repeatedMs)} | ${per(h.unchanged)} | ${per(h.unchangedMs)} |`),
        "", "| 委譲したコマンド | 回 | ms |", "| --- | ---: | ---: |", ...Object.entries(profile.forms ?? {}).sort(([, a], [, b]) => b[0] - a[0]).map(([name, [ms, count]]) => `| ${name} | ${per(count)} | ${per(ms)} |`),
        "", `コアが実行したコマンド：1 tick あたり ${per(profile.instructions ?? 0)}`,
        "", "| \`readEntityField\` のキー | 回 | ms |", "| --- | ---: | ---: |", ...Object.entries(profile.fields ?? {}).sort(([, a], [, b]) => b[0] - a[0]).map(([name, [ms, count]]) => `| ${name} | ${per(count)} | ${per(ms)} |`),
        "", "| 操作 1 回（計測窓の後） | µs |", "| --- | ---: |", ...Object.entries(profile.singles ?? {}).map(([name, us]) => `| ${name} | ${us.toFixed(1)} |`),
        "", "| Script API | 回 | ms | 繰り返し | ms | marker | ms | ホスト操作の外 | ms |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
        ...Object.entries(profile.api).sort(([, a], [, b]) => b.ms - a.ms).filter(([, a]) => a.calls >= stats.runTick.ticks / 10).map(([name, a]) => `| ${name} | ${per(a.calls)} | ${per(a.ms)} | ${per(a.repeated)} | ${per(a.repeatedMs)} | ${per(a.marker)} | ${per(a.markerMs)} | ${per(a.core)} | ${per(a.coreMs)} |`),
        "", `計時できなかった API：${profile.fixed?.length ? profile.fixed.join("、") : "なし"}`,
        "", "| エンティティ | 数 |", "| --- | ---: |", ...Object.entries(profile.entities ?? {}).sort(([, a], [, b]) => b - a).map(([name, count]) => `| ${name} | ${count} |`),
        "", "| 列挙の形 | 種類 | 回 / tick | ms / tick（marker あり） | ms / tick（marker なし） |", "| --- | ---: | ---: | ---: | ---: |");
      for (const kind of ["all", "tags", "type", "players"]) {
        const list = profile.enumerations?.filter(one => one.kind === kind) ?? [];
        const total = (cost: (one: typeof list[number]) => number) => per(list.reduce((n, one) => n + one.count * cost(one), 0));
        out.push(`| ${kind} | ${list.length} | ${total(() => 1)} | ${total(one => one.withMarkers)} | ${total(one => one.withoutMarkers)} |`);
      }
    }
    if (mode === "capacity" && profile?.capacity) out.push("", `## コールバックの時間と tick の間隔（プレイヤー${label(player)}）`, "", "| 使う ms | 間隔の平均 | 中央値 | 95% | TPS |", "| ---: | ---: | ---: | ---: | ---: |",
      ...profile.capacity.map(({ busy, mean, median, p95 }) => `| ${busy} | ${mean.toFixed(1)} | ${median} | ${p95} | ${(1000 / mean).toFixed(1)} |`));
  }
  return out.join("\n") + "\n";
}

async function main() {
  const { values } = parseArgs({ options: { input: { type: "string" }, converted: { type: "string" }, out: { type: "string" },
    runs: { type: "string", default: "3" }, ticks: { type: "string", default: "100" }, modes: { type: "string", default: modes.join(",") }, retries: { type: "string", default: "2" },
    actions: { type: "string", multiple: true }, sections: { type: "string" } } });
  const rounds = Number(values.runs), ticks = Number(values.ticks), retries = Number(values.retries), chosen = values.modes.split(",") as ProfileMode[];
  if (!values.out || !values.input === !values.converted || !(rounds >= 1) || !(ticks >= 1) || !(Number.isInteger(retries) && retries >= 0) || chosen.some(mode => !knownModes.includes(mode))) {
    throw new Error("--out と、--input か --converted のどちらか一方が要ります。--modes は plain,lines,calls,capacity,unchanged,skip,skipTimed,skipCheck,interpreted,heavy,play,playSkip,playSkipTimed から選びます。--retries は 0 以上の整数です");
  }
  const actions: PlayerAction[] = (values.actions ?? []).flatMap(file => parseActions(readFileSync(file, "utf8")));
  if (chosen.some(mode => playModes.has(mode)) !== actions.length > 0) throw new Error("play・playSkip・playSkipTimed には --actions が要ります。ほかの種類だけなら書けません");
  const sections = actions.length ? parseSections(values.sections ?? "全部:1", actions.length) : [];
  const out = resolve(values.out), temp = mkdtempSync(join(tmpdir(), "je2be-profile-"));
  let release: (() => void) | undefined, lock: DirLock | undefined;
  try {
    mkdirSync(out, { mode: 0o700 });
    let converted = values.converted && resolve(values.converted);
    // Before the lock, which other worktrees wait for.
    if (!converted) {
      const sources = join(temp, "sources");
      mkdirSync(sources);
      execFileSync("python3", ["-I", join(repoRoot, "scripts/extract_smoke_worlds.py"), resolve(values.input!), sources], { stdio: "ignore", timeout: 180_000 });
      if (readdirSync(sources).length !== 1) throw new Error("ワールドが 1 つだけの ZIP を指定してください");
      converted = join(out, "world");
      const { conversion } = convert(join(sources, readdirSync(sources)[0]!), converted);
      if (conversion !== "ok") throw new Error(`変換に失敗しました：${conversion}${conversion === "missing_grammar" ? "（npm run setup:grammars で導入する）" : ""}`);
    }
    release = await acquireServerTestLock();
    const servers = new DirLock(paths.bedrockServer);
    servers.acquire();
    lock = servers;
    const bds = join(temp, "bds"), runs: ProfileRun[] = [];
    prepareBedrockDir(bds);
    const plan = [...Array(rounds).keys()].flatMap(i => chosen.filter(mode => i === 0 || !onceModes.has(mode)).map(mode => ({ mode, round: i + 1 })));
    for (const { mode, round } of plan) for (const player of playModes.has(mode) ? [true] : [false, true]) {
      const { value, overlapped, attempts } = await remeasure(async () => {
        const world = join(temp, "world");
        cpSync(converted, world, { recursive: true });
        const load = loadavg()[0]!.toFixed(1);
        const observation = await observe(world, bds, ticks, player ? { clicks: 0, ...(playModes.has(mode) && { actions, sections }) } : undefined, mode);
        return { value: { load, observation }, other: observation.otherCpu };
      }, playModes.has(mode) ? 0 : retries, OVERLAP_CORES);
      const { observation } = value;
      runs.push({ mode, player, round, ...value, overlapped, memoryShort: memoryShort(observation.memory), attempts: attempts.map(one => one ?? null) });
      writeFileSync(join(out, "report.json"), JSON.stringify(runs, null, 1), { mode: 0o600 });
      writeFileSync(join(out, "report.md"), markdown(runs), { mode: 0o600 });
      console.log(`${mode} ${label(player)} ${round}: runTick 中央値 ${observation.stats?.runTick.median ?? "—"} ms${mode !== "plain" && !observation.profile ? "（内訳を受け取れず）" : ""}、計測以外の CPU ${attempts.map(one => cpuCell(one)).join(" → ")}${overlapped ? "、重なり" : ""}${memoryShort(observation.memory) ? "、メモリ不足" : ""}`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
    lock?.release();
    release?.();
  }
}

if (import.meta.main) await main();
