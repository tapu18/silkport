// main の全件の所要時間の伸びを、読み取りだけで数える（#2180）。CI の設定や所要時間表は変えない。
// 使い方: node tools/full-ci-breakdown.ts tests <前の run ID,...> <後の run ID,...> [--cache <dir>]
//           実機テストのログから、ファイル・シナリオの ID ごとの秒数（run の中央値）と、前後の差を出す
//         node tools/full-ci-breakdown.ts parallel <run ID,...> [--cache <dir>]
//           実機ジョブの経過の間、リポジトリ全体で同時に動いていたジョブの本数を出す
//         node tools/full-ci-breakdown.ts queue <開始の日時> <終了の日時> [--cache <dir>]
//           その間に始まった CI から、全件を流した PR の本数と順番待ちを数え、並列数と同時件数を変えたときを試算する（#2235）
// 接続を張り直す gh api では数百件の取得に時間がかかるため、gh のトークンで fetch を使い、接続を使い回す。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDurations, parseIdSeconds } from "./update-server-test-durations.ts";

export type Job = { id: number; run_id: number; name: string; created_at: string; started_at: string | null; completed_at: string | null; conclusion: string | null; runner_name: string | null; run_attempt?: number };
/** ログから読んだ 1 つの run の秒数。キーは「種類 名前」（java・bedrock・playtest は ID、file はパス） */
export type Seconds = Map<string, number>;

const suites = ["packages/bridge/src/scenario/scenarios.servers.test.ts", "packages/bridge/src/playtest.servers.test.ts"];
const isServerJob = ({ name }: Job) => /^servers \/ (?!result$)/.test(name);

/** ジョブのログを、ID で分けるテストは ID ごと、ほかはファイルごとの秒数にする。再試行したシナリオは入らない */
export function readSeconds(logs: string[]): Seconds {
  const out: Seconds = new Map();
  for (const log of logs) {
    for (const [kind, values] of Object.entries(parseIdSeconds(log))) for (const [id, seconds] of values) out.set(`${kind} ${id}`, seconds);
    for (const [path, seconds] of parseDurations(log)) if (!suites.includes(path)) out.set(`file ${path}`, seconds);
  }
  return out;
}

export const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

export type Change = { key: string; before: number | undefined; after: number | undefined };
/** run ごとの秒数の中央値を、前後で並べる。片方のどの run にもなければ、そちらは undefined（新しい・消えた） */
export function compare(before: Seconds[], after: Seconds[]): Change[] {
  const middle = (runs: Seconds[], key: string) => {
    const values = runs.flatMap((run) => run.get(key) ?? []);
    return values.length ? median(values) : undefined;
  };
  return [...new Set([...before, ...after].flatMap((run) => [...run.keys()]))].sort()
    .map((key) => ({ key, before: middle(before, key), after: middle(after, key) }));
}

/**
 * 実際に動いたジョブ。省いたもの、再実行で引き継いだ写し、ランナーに載る前に取り消したものを除く。
 * 載る前に取り消したジョブは runner_name が空で、started_at に登録の時刻が入り、取り消すまで動いていたように見える。
 */
export function ranJobs(jobs: Job[]): (Job & { start: number; end: number })[] {
  const seen = new Set<string>();
  return jobs.flatMap((job) => {
    if (!job.started_at || !job.completed_at || !job.runner_name || job.conclusion === "skipped") return [];
    const start = Date.parse(job.started_at);
    const end = Date.parse(job.completed_at);
    const key = `${job.run_id} ${job.name} ${start}`;
    if (end <= start || seen.has(key)) return [];
    seen.add(key);
    return [{ ...job, start, end }];
  });
}

/** time の時点で動いているジョブの本数 */
export const running = (jobs: { start: number; end: number }[], time: number): number => jobs.filter(({ start, end }) => start <= time && time < end).length;

/** 1 回の全件。at は順番を待ち始めた時刻（main は始まった時刻）、jobs は実機ジョブの長さ。時間はどれもミリ秒 */
export type Full = { main: boolean; at: number; jobs: number[] };
/** parallel は PR の全件の max-parallel、limit は同時に流す PR の件数、besideMain は main の全件の実行中の件数 */
export type Form = { parallel: number; limit: number; besideMain: number };
/**
 * 同じ全件を別の形で流したときの開始と終了を試算する。枠は 20、main の全件は 12 本まで。
 * 枠は、流せるようになった順にジョブへ渡す（GitHub の渡す順は未確認）。others は全件以外のジョブで、実際の時刻のまま枠を使う。
 */
export function simulate(fulls: Full[], others: { start: number; end: number }[], form: Form, slots = 20): { start: number; end: number }[] {
  const order = fulls.map((_, index) => index).sort((a, b) => fulls[a]!.at - fulls[b]!.at);
  const out = fulls.map(() => ({ start: NaN, end: NaN }));
  const next = fulls.map(() => 0);
  const active: number[] = [];
  const busy: { full: number; end: number }[] = [];
  const ready: { full: number; length: number }[] = [];
  const edges = [...new Set([...fulls.map(({ at }) => at), ...others.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b);
  let edge = 0;
  while (order.length || active.length) {
    const now = Math.min(edges[edge] ?? Infinity, ...busy.map(({ end }) => end));
    if (edges[edge] === now) edge++;
    for (let index = busy.length - 1; index >= 0; index--) if (busy[index]!.end <= now) busy.splice(index, 1);
    for (let index = active.length - 1; index >= 0; index--) {
      const full = active[index]!;
      if (next[full] === fulls[full]!.jobs.length && ![...busy, ...ready].some((job) => job.full === full)) {
        out[full]!.end = now;
        active.splice(index, 1);
      }
    }
    for (const main of [true, false]) for (let index = 0; index < order.length && fulls[order[index]!]!.at <= now;) {
      const full = order[index]!;
      const limit = active.some((other) => fulls[other]!.main) ? form.besideMain : form.limit;
      if (fulls[full]!.main !== main || !main && active.filter((other) => !fulls[other]!.main).length >= limit) { index++; continue; }
      order.splice(index, 1);
      active.push(full);
      out[full]!.start = now;
    }
    for (const full of active) {
      const { main, jobs } = fulls[full]!;
      let held = [...busy, ...ready].filter((job) => job.full === full).length;
      for (; held < (main ? 12 : form.parallel) && next[full]! < jobs.length; held++) ready.push({ full, length: jobs[next[full]!++]! });
    }
    for (let free = slots - busy.length - running(others, now); free > 0 && ready.length; free--) {
      const { full, length } = ready.shift()!;
      busy.push({ full, end: now + length });
    }
  }
  return out;
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const fixed = (value: number | undefined) => value === undefined ? "-" : value.toFixed(1);

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--cache");
  const cache = at >= 0 ? args.splice(at, 2)[1] : undefined;
  const [mode, ...lists] = args;
  const runIds = lists.map((list) => list.split(","));
  const [since, until] = lists.map((time) => Date.parse(time)) as [number, number];
  if (!(mode === "queue" ? lists.length === 2 && since < until
    : (mode === "tests" && lists.length === 2 || mode === "parallel" && lists.length === 1) && runIds.flat().every((id) => /^\d+$/.test(id)))) {
    console.error("usage: node tools/full-ci-breakdown.ts tests <run ID,...> <run ID,...> | parallel <run ID,...> | queue <from> <to>  [--cache <dir>]");
    process.exit(2);
  }
  if (cache) mkdirSync(cache, { recursive: true });
  const token = execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  const repository = /github\.com[:/](.+?)(?:\.git)?$/.exec(execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim())![1]!;
  const get = async (path: string): Promise<string> => {
    for (let retries = 4; ; retries--) {
      try {
        const response = await fetch(`https://api.github.com/repos/${repository}/actions/${path}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
        return await response.text();
      } catch (error) {
        if (!retries) throw error;
      }
    }
  };
  const cached = async (name: string, load: () => Promise<string>): Promise<string> => {
    const file = cache && join(cache, name);
    if (file && existsSync(file)) return readFileSync(file, "utf8");
    const text = await load();
    if (file) writeFileSync(file, text);
    return text;
  };
  const pages = async <T>(path: string, key: string): Promise<T[]> => {
    const out: T[] = [];
    for (let page = 1; ; page++) {
      const items = (JSON.parse(await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`)) as Record<string, T[]>)[key]!;
      out.push(...items);
      if (items.length < 100) return out;
    }
  };
  const each = async <T, R>(items: T[], work: (item: T) => Promise<R>, parallel = 8): Promise<R[]> => {
    const out: R[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: parallel }, async () => {
      while (next < items.length) { const index = next++; out[index] = await work(items[index]!); }
    }));
    return out;
  };
  // 全試行のジョブ。完了した run だけを渡す前提で保存する
  const jobsOf = async (run: string) => JSON.parse(await cached(`${run}.json`, async () => JSON.stringify(await pages<Job>(`runs/${run}/jobs?filter=all`, "jobs")))) as Job[];

  if (mode === "queue") {
    type Run = { id: number; name: string; event: string; status: string; head_branch: string };
    // 検索は 1 回 1,000 件までなので、6 時間ずつに分ける
    const step = 6 * 3600_000;
    const iso = (time: number) => new Date(time).toISOString().slice(0, 19) + "Z";
    const windows = Array.from({ length: Math.ceil((until - since) / step) }, (_, index) => since + index * step);
    const runs = (await each(windows, (from) => pages<Run>(`runs?created=${iso(from)}..${iso(Math.min(from + step, until) - 1000)}`, "workflow_runs"))).flat();
    const done = runs.filter(({ status }) => status === "completed");
    const fulls: (Full & { branch: string; start: number; end: number; cancelled: boolean })[] = [];
    const others: { start: number; end: number }[] = [];
    await each(done, async (run) => {
      const jobs = await jobsOf(String(run.id));
      const turns = jobs.filter(({ name }) => name === "全件の順番待ち");
      const turn = turns.filter(({ conclusion }) => conclusion === "success").sort((a, b) => a.run_attempt! - b.run_attempt!)[0];
      const pr = run.event === "pull_request";
      const attempt = pr ? turn?.run_attempt : 1;
      const ran = ranJobs(jobs);
      // 全件の最初の試行だけを 1 回と数える。落ちたジョブの再実行は、ほかのジョブとして枠だけ使う
      const own = run.name === "CI" && (pr ? turn : run.event !== "push") ? ran.filter((job) => isServerJob(job) && job.run_attempt === attempt) : [];
      others.push(...ran.filter((job) => !own.includes(job)));
      if (!own.length) return;
      const start = Math.min(...own.map((job) => job.start));
      const waited = turns.filter(({ conclusion, completed_at }) => conclusion === "failure" && completed_at).map(({ completed_at }) => Date.parse(completed_at!));
      fulls.push({
        main: !pr, branch: run.head_branch, start, end: Math.max(...own.map((job) => job.end)), cancelled: own.some(({ conclusion }) => conclusion === "cancelled"),
        at: pr ? Math.min(Date.parse(turn!.completed_at!), ...waited) : start, jobs: own.sort((a, b) => a.start - b.start).map((job) => job.end - job.start),
      });
    }, 24);
    const prs = fulls.filter(({ main }) => !main);
    const days = (until - since) / 86_400_000;
    console.log(`CI などの実行 ${runs.length} 件（未完了で除いた ${runs.length - done.length} 件）。全件を流した PR の実行 ${prs.length} 件（1 日 ${fixed(prs.length / days)} 件、ブランチ ${new Set(prs.map(({ branch }) => branch)).size} 本、途中で取り消し ${prs.filter(({ cancelled }) => cancelled).length} 件）、main の全件 ${fulls.length - prs.length} 件。`);
    const spread = (values: number[]) => {
      const sorted = values.map((value) => value / 60_000).sort((a, b) => a - b);
      return [0.5, 0.9, 1].map((part) => sorted.length ? sorted[Math.ceil(sorted.length * part) - 1]!.toFixed(0) : "-").join("・");
    };
    console.log("\n分。中央値・90% 点・最大。経過は、途中で取り消した実行を除く\n\n| 形（PR の並列・同時件数・main の実行中の件数） | PR の順番待ち | PR の全件の経過 | PR の待ちと経過の計 | main の全件の経過 |\n| --- | ---: | ---: | ---: | ---: |");
    const row = (name: string, times: { start: number; end: number }[]) => {
      const pick = (main: boolean, value: (time: { start: number; end: number }, full: Full) => number, whole = true) =>
        spread(fulls.flatMap((full, index) => full.main === main && !(whole && full.cancelled) ? [value(times[index]!, full)] : []));
      console.log(`| ${name} | ${pick(false, ({ start }, { at }) => start - at, false)} | ${pick(false, ({ start, end }) => end - start)} | ${pick(false, ({ end }, { at }) => end - at)} | ${pick(true, ({ start, end }) => end - start)} |`);
    };
    row("実測", fulls);
    for (const [parallel, limit, besideMain] of [[20, 2, 2], [8, 2, 1], [8, 2, 2], [20, 2, 1], [12, 2, 1]] as const) {
      row(`試算 ${parallel}・${limit}・${besideMain}`, simulate(fulls, others, { parallel, limit, besideMain }));
    }
  } else if (mode === "tests") {
    const [before, after] = await Promise.all(runIds.map((ids) => Promise.all(ids.map(async (run) => {
      const jobs = (await jobsOf(run)).filter((job) => isServerJob(job) && job.conclusion === "success");
      return readSeconds(await each(jobs, ({ id }) => cached(`${id}.log`, () => get(`jobs/${id}/logs`))));
    }))));
    const changes = compare(before!, after!);
    const kindOf = (key: string) => {
      const [kind, name] = key.split(" ") as [string, string];
      return kind !== "file" ? kind : name.includes("/versioned-grammar") ? "grammar" : name.startsWith("poc/") ? "poc" : name.split("/").slice(0, 2).join("/");
    };
    const sum = (rows: Change[], side: "before" | "after") => rows.reduce((total, row) => total + (row[side] ?? 0), 0) / 60;
    console.log("| 種類 | 前の件数 | 前（分） | 後の件数 | 後（分） | 新しい分 | 消えた分 | 前からある分の伸び |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const kind of [...new Set(changes.map(({ key }) => kindOf(key))), "計"]) {
      const rows = changes.filter(({ key }) => kind === "計" || kindOf(key) === kind);
      const both = rows.filter((row) => row.before !== undefined && row.after !== undefined);
      const added = rows.filter((row) => row.before === undefined);
      const removed = rows.filter((row) => row.after === undefined);
      console.log(`| ${kind} | ${rows.length - added.length} | ${fixed(sum(rows, "before"))} | ${rows.length - removed.length} | ${fixed(sum(rows, "after"))} | ${fixed(sum(added, "after"))}（${added.length} 件） | ${fixed(sum(removed, "before"))} | ${fixed(sum(both, "after") - sum(both, "before"))} |`);
    }
    const top = (title: string, rows: Change[]) => {
      console.log(`\n${title}\n\n| 対象 | 前（秒） | 後（秒） |\n| --- | ---: | ---: |`);
      for (const { key, before, after } of rows.slice(0, 25)) console.log(`| ${key} | ${fixed(before)} | ${fixed(after)} |`);
    };
    top("後の秒数の上位", [...changes].sort((a, b) => (b.after ?? 0) - (a.after ?? 0)));
    top("増えた秒数の上位", [...changes].sort((a, b) => (b.after ?? 0) - (b.before ?? 0) - (a.after ?? 0) + (a.before ?? 0)));
  } else {
    console.log("| run | 実機ジョブ | 合計（分） | 経過（分） | 平均の本数 | 待ちの中央値・最大（分） | 枠待ちの割合 | そのときの全体の本数（中央値・最大） | うち この実行・PR の CI・Converter OS・ほか |\n| --- | ---: | ---: | ---: | ---: | --- | ---: | --- | --- |");
    for (const run of runIds[0]!) {
      const own = ranJobs(await jobsOf(run)).filter(isServerJob);
      const from = Math.min(...own.map(({ start }) => start));
      const to = Math.max(...own.map(({ end }) => end));
      type Run = { id: number; name: string; event: string; created_at: string; updated_at: string };
      const day = (time: number) => new Date(time).toISOString().slice(0, 19) + "Z";
      // 6 時間より前に始まって重なる実行は数えない
      const near = JSON.parse(await cached(`${run}-near.json`, async () =>
        JSON.stringify(await pages<Run>(`runs?created=${day(from - 6 * 3600_000)}..${day(to)}`, "workflow_runs")))) as Run[];
      const runs = near.filter((other) => Date.parse(other.updated_at) >= from);
      const all = (await each(runs, async (other) => ranJobs(await jobsOf(String(other.id))).map((job) => ({ ...job, source: String(other.id) === run ? "own"
        : other.name === "Converter OS" ? "os" : other.name === "CI" && other.event === "pull_request" ? "pr" : "other" })))).flat();
      const seconds = own.reduce((total, { start, end }) => total + end - start, 0);
      const waits = own.map(({ start, created_at }) => (start - Date.parse(created_at)) / 60_000).filter((wait) => wait >= 0);
      const times = Array.from({ length: Math.ceil((to - from) / 30_000) }, (_, index) => from + index * 30_000);
      // max-parallel の 12 本に届かないのに、始まっていないジョブがある時刻。ほかの実行と枠を取り合っている
      const starved = times.filter((time) => running(own, time) < 12 && own.some(({ start }) => start > time));
      const at = (source?: string) => starved.map((time) => running(all.filter((job) => !source || job.source === source), time));
      const totals = at();
      console.log(`| ${run} | ${own.length} | ${fixed(seconds / 60_000)} | ${fixed((to - from) / 60_000)} | ${fixed(seconds / (to - from))} | ${fixed(median(waits))}・${fixed(Math.max(...waits))} | ${(100 * starved.length / times.length).toFixed(0)}% | ${starved.length ? `${fixed(median(totals))}・${Math.max(...totals)}` : "-"} | ${["own", "pr", "os", "other"].map((source) => fixed(mean(at(source)))).join("・")} |`);
    }
  }
}
