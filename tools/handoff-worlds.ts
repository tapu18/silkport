// 所有者の実クライアント確認に渡すワールド一式を作り、BDS で起動を確かめる（#1277、docs/output-validation.md）。
//
//   node tools/handoff-worlds.ts --map rewind-satellite=<配布ZIP|Javaワールド> --actions rewind-satellite=<操作の手順の JSON> \
//     [--rewrites rewind-satellite=<書き直しのディレクトリ> | --no-rewrites rewind-satellite] [--out <新しいディレクトリ>]
//
// 書き直し（Tier3）は、指定がなければ ~/.local/share/silkport/rewrites/<仮名>/rewrites にあるものを取り込む（#1884）。
// 出力先（既定 ~/.local/share/silkport/handoff/<日付>-<コミット>/）に、代表マップ・独自クラフトの確認用ワールド・指定した配布マップの
// .mcworld と変換レポート、BDS での観測、SHA-256 を置く。配布マップの入力名は出力に書かない（仮名だけ）。
// BDS の観測は 2 回：プレイヤーなし（smoke:corpus と同じ）と、擬似プレイヤーを初期スポーンに入れた回（#1300）。
// プレイヤーありの回は、観測の後に持ち物を記録し、interaction を近い順に最大 --clicks 個右クリックする。
// 操作の手順があるワールドは、もう 1 回、新しい写しで起動して手順を順に行い、ランタイムが止まらないことを判定に入れる（#1520）。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { paths, repoRoot } from "../packages/bridge/src/paths.ts";
import { DirLock } from "../packages/bridge/src/resources.ts";
import { acquireServerTestLock } from "../packages/bridge/src/server-test-lock.ts";
import type { PlayerAction } from "../packages/bridge/src/probe-contract.ts";
import { describeAction, readActions } from "./handoff-actions.ts";
import { humanColumn, humanMarkdown, summarizeHuman, type HumanSummary } from "./handoff-human.ts";
import { inputMarkdown } from "./handoff-inputs.ts";
import { disturbances, loadMarkdown, loadNote, type Disturbance } from "./handoff-load.ts";
import { invisibleMarkdown, invisibleNote, resourcePackNames, summarizeInvisible, type InvisibleReport, type InvisibleSummary } from "./handoff-invisible.ts";
import { routeMarkdown } from "./handoff-routes.ts";
import { observe, prepareBedrockDir, UNCLASSIFIED, type Observation } from "./smoke-corpus.ts";

type Run = Observation & { failedLineCount: { load: number; tick: number }; /** Other work on the machine during this run (#1931). */ disturbed?: Disturbance[] };

interface Report extends InvisibleReport {
  warnings: (InvisibleReport["warnings"][number] & { code: string; severity: string })[];
  rewrites?: { id: string; status: string; reason?: string }[];
}
interface WorldSummary {
  name: string;
  file: string;
  sha256: string;
  bytes: number;
  warnings: { bySeverity: Record<string, number>; byCode: Record<string, number> };
  rewrites: { id: string; status: string; reason?: string }[];
  /** The directory the rewrites were read from. Absent when none was used (#1884). */
  rewritesDir?: string;
  /** Without a player, as smoke:corpus. */
  bedrock: Run;
  /** With a simulated player at the world spawn (#1300). */
  bedrockPlayer: Run;
  /** The work's operations, and a third run that does them (#1520). Absent when none were given. */
  actions?: PlayerAction[];
  bedrockActions?: Run;
  /** What the machine alone can tell: nothing stopped, and every operation was done. */
  ok: boolean;
  /** Which operations a person could not have done the same way, by scene (#1866). */
  human?: HumanSummary;
  /** What people cannot see, and the resource packs in the file (#1909). */
  invisible?: InvisibleSummary;
  verdict?: string;
}

const completed = (b: Run) => b.loaded && b.packStarted && b.loadCompleted && b.observationCompleted
  && Object.values(b.errors).every((codes) => !codes.INITIALIZATION_FAILED && !codes.TICK_STOPPED)
  // 使い回しの検証モード（#1517）では、比べた回数を読めて、不一致がないことも条件にする
  && (!b.reuse || (b.reuse.counts?.mismatches === 0 && !b.reuse.mismatches.length));

/** 手順をすべて行い、どの操作の後にもランタイムが止まらなかった。行えなかった操作があると、その先を確かめたことにならない。 */
function actionsPass(actions: PlayerAction[] | undefined, b: Run | undefined): boolean {
  if (!actions) return true;
  const results = b?.player?.actions ?? [];
  return !!b && completed(b) && b.player?.spawned === true && b.player.actionsCompleted === true
    && results.length === actions.length && results.every((one) => one.done && !one.stopped);
}

/** 「通過」の条件。UNCLASSIFIED は変換レポートの規則の抜けで、所有者に渡す前に直す（#1301）。 */
export const passes = (w: Omit<WorldSummary, "ok">): boolean => completed(w.bedrock) && completed(w.bedrockPlayer)
  && w.bedrockPlayer.player?.spawned === true && w.rewrites.every((one) => one.status === "adopted")
  && !w.warnings.byCode[UNCLASSIFIED] && actionsPass(w.actions, w.bedrockActions);

const humanSummary = (w: Pick<WorldSummary, "actions" | "bedrockActions">): HumanSummary | undefined =>
  w.actions && summarizeHuman(w.actions, w.bedrockActions?.player?.actions ?? []);

/** 判定の文。機械が止まらずに進んでも、人の条件を通らない操作に頼った場面があれば「通過」と書かない（#1866）。 */
export function verdict(w: Omit<WorldSummary, "human" | "verdict">): string {
  if (!w.ok) return "要確認";
  const scenes = humanSummary(w)?.scenes.filter((scene) => scene.unmet).length ?? 0;
  return scenes ? `機械では進む（人の条件は未確認 ${scenes} 場面）` : "通過";
}

/** 操作の回が、最初の操作の前に待つ tick。プレイヤーが入り、ワールドが動き出すまで。 */
const settleTicks = 100;
const representativeActions = join(repoRoot, "packages/bridge/src/representative-map/handoff-actions.json");
const isInside = (parent: string, path: string) => { const to = relative(parent, path); return !to.startsWith("..") && !isAbsolute(to); };

const ownWorlds = ["representative-map", "crafting-recipes"];
const dataDir = join(homedir(), ".local/share/silkport");
const label = /^[a-z0-9][a-z0-9-]*$/;

function pairs(values: string[] | undefined, option: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const value of values ?? []) {
    const at = value.indexOf("=");
    const name = value.slice(0, at), path = value.slice(at + 1);
    if (at < 1 || !label.test(name) || !path || result.has(name)) throw new Error(`--${option} は <仮名>=<パス> の形で、仮名は英小文字・数字・ハイフン: ${option}`);
    if (!existsSync(path)) throw new Error(`--${option} ${name} の入力がありません`);
    result.set(name, resolve(path));
  }
  return result;
}

/** 仮名ごとの書き直しの場所。--rewrites、なければ既定の場所（<root>/<仮名>/rewrites）。--no-rewrites の仮名は入れない（#1884）。 */
export function resolveRewrites(maps: Iterable<string>, given: ReadonlyMap<string, string>, without: readonly string[], root: string): Map<string, string> {
  const names = [...maps];
  for (const name of given.keys()) if (!names.includes(name)) throw new Error(`--rewrites ${name} に対応する --map がありません`);
  for (const name of without) {
    if (!names.includes(name)) throw new Error(`--no-rewrites ${name} に対応する --map がありません`);
    if (given.has(name)) throw new Error(`${name} に --rewrites と --no-rewrites の両方は指定できません`);
  }
  const result = new Map<string, string>();
  for (const name of names) {
    if (without.includes(name)) continue;
    const standard = join(root, name, "rewrites");
    const dir = given.get(name) ?? (existsSync(join(standard, "rewrites.json")) ? standard : undefined);
    if (dir) result.set(name, dir);
  }
  return result;
}

function commit(): { short: string; dirty: boolean } {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  return { short: git("rev-parse", "--short=7", "HEAD"), dirty: git("status", "--porcelain", "--untracked-files=no") !== "" };
}

const count = (values: string[]) => values.reduce<Record<string, number>>((all, one) => ({ ...all, [one]: (all[one] ?? 0) + 1 }), {});
const sorted = (counts: Record<string, number>) => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a < b ? -1 : 1));
const lines = (groups: Observation["failedLines"]["load"]) =>
  Object.values(groups).flatMap((group) => Object.values(group)).reduce((n, item) => n + item.lines, 0);

function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}): void {
  execFileSync(command, args, { cwd: repoRoot, stdio: "inherit", env: { ...process.env, ...env } });
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: {
    map: { type: "string", multiple: true }, rewrites: { type: "string", multiple: true },
    "no-rewrites": { type: "string", multiple: true },
    actions: { type: "string", multiple: true }, "maps-only": { type: "boolean", default: false },
    out: { type: "string" }, ticks: { type: "string", default: "600" }, clicks: { type: "string", default: "10" },
  } });
  const maps = pairs(values.map, "map");
  const given = pairs(values.rewrites, "rewrites"), without = values["no-rewrites"] ?? [];
  const rewrites = resolveRewrites(maps.keys(), given, without, join(dataDir, "rewrites"));
  const own = values["maps-only"] ? [] : ownWorlds;
  if (!own.length && !maps.size) throw new Error("--maps-only には --map が必要です");
  const actions = new Map<string, PlayerAction[]>(own.length ? [["representative-map", readActions(representativeActions)]] : []);
  for (const [name, path] of pairs(values.actions, "actions")) {
    if (!maps.has(name) && !own.includes(name)) throw new Error(`--actions ${name} に対応するワールドがありません`);
    // 作品の座標を含むため、リポジトリに入れない
    if (maps.has(name) && isInside(repoRoot, path)) throw new Error(`--actions ${name} はリポジトリの外に置いてください`);
    actions.set(name, readActions(path));
  }
  for (const name of ownWorlds) if (maps.has(name)) throw new Error(`仮名 ${name} は使えません`);
  const ticks = Number(values.ticks);
  if (!/^\d+$/.test(values.ticks) || ticks < 1 || ticks > 72_000) throw new Error("--ticks は 1〜72000");
  const clicks = Number(values.clicks);
  if (!/^\d+$/.test(values.clicks) || clicks > 100) throw new Error("--clicks は 0〜100");

  const head = commit();
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const out = resolve(values.out ?? join(dataDir, "handoff", `${date}-${head.short}${head.dirty ? "-dirty" : ""}`));
  if (isInside(repoRoot, out)) throw new Error("出力先はリポジトリの外にしてください（配布マップの変換結果を git に入れないため）");
  for (const input of maps.values()) {
    if (isInside(input, out)) throw new Error("出力先が入力の中にあります");
  }
  mkdirSync(dirname(out), { recursive: true });
  mkdirSync(out, { mode: 0o700 });
  console.log(`出力先: ${out}（コミット ${head.short}${head.dirty ? "、未コミットの変更あり" : ""}）`);
  for (const name of maps.keys()) {
    const dir = rewrites.get(name);
    console.log(`${name}: 書き直しの場所 ${dir ? `${dir}${given.has(name) ? "" : "（既定の場所）"}` : without.includes(name) ? "なし（--no-rewrites）" : "なし（既定の場所にもない）"}`);
  }

  // 1. 独自クラフトの確認用ワールド（#1096）。テストが Java で記録・BDS で照合した後に、同じ Java ワールドを CLI で変換して残す。
  //    vitest は自分で実サーバーのロックを取るため、ここではロックを持たずに呼ぶ。
  if (own.length) run("npx", ["vitest", "run", "--config", "vitest.servers.config.ts", "poc/crafting-recipes/converted-world.servers.test.ts"],
    { JE2BE_ACCEPTANCE_ARTIFACTS: out });

  // The test runs this inside vitest, which holds the lock.
  const releaseLock = process.env.VITEST ? undefined : await acquireServerTestLock();
  const bdsLock = new DirLock(paths.bedrockServer);
  const temp = mkdtempSync(join(tmpdir(), "je2be-handoff-"));
  try {
    // 2. 代表マップ（#421）。Java で初期状態を組んで変換する。照合は走らせない。
    if (own.length) run(process.execPath, ["packages/bridge/src/representative-map/main.ts", "--export", join(out, "representative-map.mcworld")]);

    // 3. 配布マップ（#901）。利用者と同じ CLI で変換する。
    for (const [name, input] of maps) {
      const args = ["packages/converter/src/cli.ts", "convert", input, "--out", join(out, `${name}.mcworld`)];
      const dir = rewrites.get(name);
      if (dir) args.push("--rewrites", dir);
      // 入力のパスは標準出力の要約に出るため、ログとして残さない
      execFileSync(process.execPath, args, { cwd: repoRoot, stdio: ["ignore", "ignore", "inherit"],
        env: { ...process.env, JAVA_TOOL_OPTIONS: "-Xmx2g", JDK_JAVA_OPTIONS: "", _JAVA_OPTIONS: "" } });
      console.log(`${name}: 変換しました`);
    }

    // 4. すべて BDS で、パックの初期化・#minecraft:load・ticks tick を観測する（smoke:corpus と同じ観測）。
    bdsLock.acquire();
    const bdsDir = join(temp, "bds");
    prepareBedrockDir(bdsDir);
    const worlds: WorldSummary[] = [];
    for (const name of [...own, ...maps.keys()]) {
      const file = `${name}.mcworld`;
      const archive = join(out, file);
      const bytes = readFileSync(archive);
      const report = JSON.parse(readFileSync(`${archive}.report.json`, "utf8")) as Report;
      const steps = actions.get(name), rewritesDir = rewrites.get(name);
      const runs: Run[] = [];
      for (const player of [undefined, { clicks }, ...steps ? [{ clicks: 0, actions: steps }] : []]) {
        // observe moves the world away, so each run gets its own copy.
        const world = join(temp, name);
        execFileSync("python3", ["-I", "-c", "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", archive, world]);
        const observed = await observe(world, bdsDir, player && "actions" in player ? Math.min(ticks, settleTicks) : ticks, player);
        runs.push({ ...observed, failedLineCount: { load: lines(observed.failedLines.load), tick: lines(observed.failedLines.tick) }, disturbed: disturbances(observed) });
      }
      const [bedrock, bedrockPlayer, bedrockActions] = runs as [Run, Run, Run?];
      const measured = {
        name, file, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length,
        warnings: { bySeverity: sorted(count(report.warnings.map((w) => w.severity))), byCode: sorted(count(report.warnings.map((w) => w.code))) },
        rewrites: (report.rewrites ?? []).map(({ id, status, reason }) => ({ id, status, ...(reason && { reason }) })), ...(rewritesDir && { rewritesDir }),
        invisible: summarizeInvisible(report, resourcePackNames(bytes)),
        bedrock, bedrockPlayer, ...(steps && { actions: steps }), ...(bedrockActions && { bedrockActions }),
      };
      const judged = { ...measured, ok: passes(measured) }, human = humanSummary(judged);
      const summary: WorldSummary = { ...judged, ...(human && { human }), verdict: verdict(judged) };
      worlds.push(summary);
      for (const [label, b] of [["プレイヤーなし", bedrock], ["プレイヤーあり", bedrockPlayer]] as const) {
        console.log(`${name}（${label}）: BDS 起動 ${b.loaded}、パック ${b.packStarted}、load ${b.loadCompleted}、${b.ticks ?? "—"} tick、開始した関数 ${started(b)}、runTick 中央値 ${b.stats?.runTick.median ?? "—"} ms、失敗行 load ${b.failedLineCount.load}・tick ${b.failedLineCount.tick}${b.disturbed?.length ? `、${b.disturbed.join("・")}` : ""}`);
      }
      console.log(`${name}: 操作 ${actionSummary(summary)}、判定 ${summary.verdict}${invisibleNote(summary.invisible)}`);
      console.log(`${name}: 右クリック ${clickSummary(bedrockPlayer)}、書き直し ${summary.rewrites.map((r) => `${r.id}=${r.status}`).join(" ") || "なし"}`);
    }

    const result = { schemaVersion: 3, commit: head.short, dirty: head.dirty, createdAt: new Date().toISOString(), ticks, clicks, worlds };
    writeFileSync(join(out, "handoff.json"), JSON.stringify(result, null, 2) + "\n");
    writeFileSync(join(out, "SHA256SUMS"), worlds.map((w) => `${w.sha256}  ${w.file}\n`).join(""));
    writeFileSync(join(out, "handoff.md"), markdown(result));
    console.log(`一覧: ${join(out, "handoff.md")}`);
    console.log(`内容: ${readdirSync(out).sort().join(", ")}`);
    const status = statusLines(basename(out), result);
    if (status.length) console.log(["", "#48 の表の、自分の作品の行の「一式」に貼る 1 行（docs/output-validation.md「渡すときの手順」）:", ...status].join("\n"));
    return worlds.every((w) => w.ok) ? 0 : 1;
  } finally {
    rmSync(temp, { recursive: true, force: true });
    bdsLock.release();
    releaseLock?.();
  }
}

function actionSummary(w: Pick<WorldSummary, "actions" | "bedrockActions">): string {
  if (!w.actions) return "操作は未確認";
  const p = w.bedrockActions?.player, results = p?.actions ?? [], total = w.actions.length;
  const stopped = results.find((one) => one.stopped);
  if (stopped) return `${stopped.index + 1} / ${total} 件目で停止`;
  if (!p?.actionsCompleted || results.length < total) return `${results.length} / ${total} 件で中断`;
  const undone = results.filter((one) => !one.done).length;
  const skipped = results.filter((one) => one.skipped).length;
  return (undone ? `${undone} / ${total} 件を行えなかった` : `${total} 件とも停止なし`) + (skipped ? `（うち ${skipped} 件は条件に合わず省いた）` : "");
}

/** 書き直しの件数・場所・採否。ホームは ~ と書く。 */
function rewriteSummary(w: Pick<WorldSummary, "rewrites" | "rewritesDir">): string {
  if (!w.rewrites.length && !w.rewritesDir) return "—";
  const home = homedir();
  const dir = w.rewritesDir?.startsWith(`${home}/`) ? `~${w.rewritesDir.slice(home.length)}` : w.rewritesDir;
  return `${w.rewrites.length} 件${dir ? `（\`${dir}\`）` : ""}${w.rewrites.length ? "：" : ""}${w.rewrites.map((r) => `${r.id} ${r.status}`).join("、")}`;
}
/** 渡された作品に要対応が残っているのに、書き直しを 1 件も入れていない。判定の条件にはしない（#1884）。 */
const lacksRewrites = (w: Pick<WorldSummary, "name" | "warnings" | "rewrites">) =>
  !ownWorlds.includes(w.name) && (w.warnings.bySeverity.action ?? 0) > 0 && !w.rewrites.length;

/** 判定の文と、横に並べる注記。`handoff.md` の表と #48 に貼る 1 行で同じものを使う。 */
const judgment = (w: WorldSummary) => `${verdict(w)}${lacksRewrites(w) ? "（書き直しなし）" : ""}${invisibleNote(w.invisible)}`;

/** #48 の「作品ごとの状況」の表に貼る、作品ごとの 1 行（#1911）。自作のワールドは表にないので出さない。 */
export function statusLines(set: string, result: { commit: string; dirty: boolean; worlds: WorldSummary[] }): string[] {
  return result.worlds.filter((w) => !ownWorlds.includes(w.name)).map((w) =>
    `${w.name}: \`${set}\`（コミット \`${result.commit}\`${result.dirty ? "、未コミットの変更あり" : ""}）。判定：${judgment(w)}`);
}

const percent = (n: number, total: number) => total ? `${Math.round(n / total * 1000) / 10}%` : "—";
function started(b: Run): string {
  return b.stats ? `${b.stats.started.tick} / ${b.stats.functions}（${percent(b.stats.started.tick, b.stats.functions)}）` : "—";
}
function clickSummary(b: Run): string {
  const p = b.player;
  if (!p?.spawned) return "プレイヤーが入らなかった";
  if (p.candidates == null) return p.error ? `未完了（${p.error}）` : "未完了";
  if (!p.clicks.length) return p.candidates ? "未実行" : "interaction なし";
  const hit = p.clicks.find((c) => c.rewardsStarted.length);
  const tried = `${p.clicks.length} / ${p.candidates} 個`;
  if (hit) return `報酬の関数が開始（${hit.via === "gametest" ? "GameTest の右クリック" : "イベントの処理へ注入"}、${tried}目）`;
  const completed = p.clicks.some((c) => c.completed);
  if (!completed && p.namedCandidates === 0) return `右クリックの進捗の条件にタグが合う interaction なし、進捗の達成なし（${tried}を試行）`;
  return `${completed ? "進捗は達成したが報酬の関数は開始せず" : "進捗の達成なし"}（${tried}を試行）`;
}

export function markdown(result: { commit: string; dirty: boolean; createdAt: string; ticks: number; clicks: number; worlds: WorldSummary[] }): string {
  const yes = (value: boolean | null | undefined) => value == null ? "—" : value ? "○" : "×";
  const ms = (value: number | null | undefined) => value == null ? "—" : String(value);
  const diagnostics = (b: Run) => Object.values(b.errors).reduce((n, codes) => n + Object.values(codes).reduce((a, c) => a + c, 0), 0);
  const rows = [
    "# 実クライアント確認に渡すワールド一式", "",
    `コミット \`${result.commit}\`${result.dirty ? "（未コミットの変更あり）" : ""}、作成 ${result.createdAt}。BDS の観測は load 後の ${result.ticks} tick を 2 回：プレイヤーなしと、擬似プレイヤー 1 人を初期スポーンに入れた回。操作の手順があるワールドは、もう 1 回起動して手順を行う。`, "",
    "| ワールド | 大きさ | 要対応 | 注意 | 分類できない警告 | 書き直し | 操作 | 判定 |",
    "| --- | ---: | ---: | ---: | ---: | --- | --- | --- |",
  ];
  for (const w of result.worlds) {
    rows.push(`| ${w.file} | ${(w.bytes / 1024 / 1024).toFixed(1)} MB | ${w.warnings.bySeverity.action ?? 0} | ${w.warnings.bySeverity.caution ?? 0} | ${w.warnings.byCode[UNCLASSIFIED] ?? 0} | ${rewriteSummary(w)} | ${actionSummary(w)} | ${judgment(w)} |`);
  }
  rows.push(...loadNote(result.worlds), ...invisibleMarkdown(result.worlds));
  rows.push("", "## BDS の観測", "",
    "開始した関数は、観測の終わりまでに 1 回でも実行を始めた関数の数 / 同梱した関数の数。runTick は観測した tick ごとの所要時間（ms、1 ms 単位）。分岐は 1 回の実行の最大で、tick の上限と並べる。",
    "診断は初期化の失敗・tick の停止・関数タグの欠け・チェーンの診断の件数。", "",
    "| ワールド | プレイヤー | BDS 起動 | パック | load | tick | 開始した関数 | 達成した進捗 | runTick 中央値 / 95% / 最大 | 50 ms 超の tick | 時間予算の超過 | 分岐 最大 / 上限 | 失敗行 load / tick | 診断 | コンテンツエラー |",
    "| --- | --- | --- | --- | --- | ---: | --- | ---: | --- | ---: | ---: | --- | --- | ---: | ---: |");
  for (const w of result.worlds) {
    for (const [label, b] of [["なし", w.bedrock], ["あり", w.bedrockPlayer], ...w.bedrockActions ? [["操作の前", w.bedrockActions] as const] : []] as const) {
      const s = b.stats;
      rows.push(`| ${w.file} | ${label}${b.player && !b.player.spawned ? "（入れず）" : ""} | ${yes(b.loaded)} | ${yes(b.packStarted)} | ${yes(b.loadCompleted)} | ${b.ticks ?? "—"} | ${started(b)} | ${s ? `${s.advancements.completed} / ${s.advancements.defined}` : "—"} | ${s ? `${ms(s.runTick.median)} / ${ms(s.runTick.p95)} / ${ms(s.runTick.max)}` : "—"} | ${s?.runTick.over50 ?? "—"} | ${b.slowTicks ?? "—"} | ${s ? `${s.maxBranches} / ${s.branchBudget}` : "—"} | ${b.failedLineCount.load} / ${b.failedLineCount.tick} | ${diagnostics(b)} | ${b.contentErrors} |`);
    }
  }
  rows.push(...loadMarkdown(result.worlds));
  rows.push("", "## プレイヤーありの回", "",
    `持ち物は観測の終わり（load 後 ${result.ticks} tick）の手持ち。「壊せる」は「壊せるブロック」（can_destroy）が付いた道具の数。右クリックは interaction を（右クリックの進捗の条件にタグが合うもの → 近い順に）最大 ${result.clicks} 個、報酬の関数が始まるまで試す。「右クリック後」は最後に右クリックした直後の持ち物。`, "",
    "| ワールド | ゲームモード | 持ち物 | うち壊せる | 右クリック | 右クリック後の持ち物 / うち壊せる |", "| --- | --- | ---: | ---: | --- | --- |");
  for (const w of result.worlds) {
    const p = w.bedrockPlayer.player, items = p?.inventory?.items ?? [], after = p?.clicks.at(-1)?.inventory;
    rows.push(`| ${w.file} | ${p?.inventory?.gameMode ?? "—"} | ${p?.inventory ? items.length : "—"} | ${p?.inventory ? items.filter((i) => i.canDestroy > 0).length : "—"} | ${clickSummary(w.bedrockPlayer)} | ${after ? `${after.length} / ${after.filter((i) => i.canDestroy > 0).length}` : "—"} |`);
  }
  const operated = result.worlds.filter((w) => w.actions);
  if (operated.length) {
    rows.push("", "## 操作", "",
      `手順があるワールドを新しく起動し、load 後 ${Math.min(result.ticks, settleTicks)} tick から順に行った結果。各行は、操作の始めから、操作の後に見ていた tick の終わりまで。止まったら、その先は行わない。`,
      "関数と失敗行は、それまでに一度も始まって（失敗して）いなかったものの数。", "",
      "| ワールド | # | 操作 | 実行 | ランタイムの停止 | runTick 最大（ms）/ tick 数 | 50 ms 超の tick | 時間予算の超過 | 新しく始まった関数 | 新しい失敗行 | 人の条件 |",
      "| --- | ---: | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |");
    const cell = (text: string) => text.replaceAll("|", "\\|");
    for (const w of operated) for (const [i, action] of w.actions!.entries()) {
      const results = w.bedrockActions?.player?.actions ?? [], one = results[i];
      const failed = Object.entries(one?.failedLines ?? {}).map(([kind, n]) => `${kind} ${n}`).join("、") || "0";
      rows.push(`| ${w.file} | ${i + 1} | ${cell(describeAction(action))} | ${one ? one.skipped ? "省いた" : one.done ? "○" : `×（${cell(one.error ?? "")}）` : "未実行"} | `
        + (one ? `${one.stopped ? "止まった" : "なし"} | ${ms(one.runTick.max)} / ${one.runTick.ticks} | ${one.runTick.over50} | ${one.slowTicks} | ${one.started} | ${failed} | ${humanColumn(w.actions!, results, i)} |` : "— | — | — | — | — | — | — |"));
    }
  }
  const performed = operated.map((w) => ({ file: w.file, actions: w.actions!, results: w.bedrockActions?.player?.actions ?? [] }));
  rows.push(...humanMarkdown(performed), ...inputMarkdown(performed), ...routeMarkdown(performed));
  rows.push("", "SHA-256 は `SHA256SUMS`、警告コード別の件数、関数ごとの失敗行、持ち物の一覧、右クリックの各回は `handoff.json`、変換の詳細は各 `<ワールド>.mcworld.report.md`。", "");
  return rows.join("\n");
}

if (import.meta.main) main().then((code) => { process.exitCode = code; }, (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
