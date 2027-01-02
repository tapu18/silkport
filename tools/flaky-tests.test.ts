import { describe, expect, it } from "vitest";
import { dayWindows, formatReport, isCounted, isFailedJob, loadFailedJobs, loadIssues, mentions, parseFailedTests, parseSince } from "./flaky-tests.ts";
import type { FailedJob, FlakyRun } from "./flaky-tests.ts";

const none = { files: {}, scenarios: {} };
const run = (id: number, rest: Partial<FlakyRun> = {}): FlakyRun => ({ id, url: `https://example.test/runs/${id}`, createdAt: `2026-12-21T0${id}:00:00Z`,
  event: "pull_request", branch: `${id}-agent`, attempt: 2, conclusion: "success", ...rest });

// CI のジョブのログから切り出した行（run 50674107584、50801630925、50726172815、50653342262）
const golem = `2026-12-20T20:38:55.4909204Z \x1b[31m⎯⎯⎯⎯⎯⎯⎯\x1b[39m\x1b[1m\x1b[41m Failed Tests 1 \x1b[49m\x1b[22m\x1b[31m⎯⎯⎯⎯⎯⎯⎯\x1b[39m
2026-12-20T20:38:55.4909570Z 
2026-12-20T20:38:55.4913640Z \x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m poc/copper-golem/bedrock.servers.test.ts\x1b[2m > \x1b[22mrecords what stable scripts and commands can do with a copper golem\x1b[2m (initial run)\x1b[22m
2026-12-20T20:38:55.4917218Z \x1b[31m\x1b[1mAssertionError\x1b[22m: expected { components: [ …(10) ], …(9) } to deeply equal { components: [ …(10) ], …(9) }\x1b[39m
2026-12-20T20:38:55.4950751Z \x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m poc/copper-golem/bedrock.servers.test.ts\x1b[2m > \x1b[22mrecords what stable scripts and commands can do with a copper golem\x1b[2m (1st retry)\x1b[22m
2026-12-20T20:38:55.4951729Z \x1b[31m\x1b[1mAssertionError\x1b[22m: expected '[2026-12-20 20:33:08:934 WARN] [Scrip…' not to contain 'GOLEM_ERROR'\x1b[39m
`;
const scenario = "2026-12-21T12:50:00.0000000Z \x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m packages/bridge/src/scenario/scenarios.servers.test.ts\x1b[2m > \x1b[22mscenario datapack/decorated-pot\x1b[2m > \x1b[22mjava matches the golden data\x1b[2m (initial run, 1st retry)\x1b[22m\r\n";

describe("CI log parsing", () => {
  it("counts the first try and its retry of one test once", () => {
    expect(parseFailedTests(golem)).toEqual([{ file: "poc/copper-golem/bedrock.servers.test.ts", test: "records what stable scripts and commands can do with a copper golem" }]);
  });

  it("reads the scenario ID", () => {
    expect(parseFailedTests(scenario)).toEqual([{ file: "packages/bridge/src/scenario/scenarios.servers.test.ts",
      test: "scenario datapack/decorated-pot > java matches the golden data", scenario: "datapack/decorated-pot" }]);
  });

  it("keeps several tests of a file, parentheses in names and whole-file failures", () => {
    const log = [
      "2026-12-21T04:20:00.0000000Z  FAIL  packages/runtime-host/src/restore.servers.test.ts > keeps launches (#857) (initial run, 1st retry)",
      "2026-12-21T04:20:00.0000000Z  FAIL  packages/runtime-host/src/restore.servers.test.ts > retries only an unloaded rectangle (initial run, 1st retry)",
      "2026-12-21T04:20:00.0000000Z  FAIL  tools/agent-runner/runner.test.ts > keeps the other worker when one hits a quota (#1146)",
      "2026-12-21T04:20:00.0000000Z  FAIL  tools/broken.test.ts [ tools/broken.test.ts ]",
    ].join("\n");
    expect(parseFailedTests(log).map(({ test }) => test)).toEqual(["keeps launches (#857)", "retries only an unloaded rectangle",
      "keeps the other worker when one hits a quota (#1146)", "（ファイル全体）"]);
  });

  it("ignores logs without a Vitest failure line", () => {
    expect(parseFailedTests("2026-12-21T04:20:00.0000000Z ##[error]Process completed with exit code 1.\n2026-12-21T04:20:00.0000000Z the FAIL of x.test.ts")).toEqual([]);
  });
});

describe("jobs of an attempt", () => {
  it("finds a failed job behind more than one page of queued duplicates (#2248)", async () => {
    const jobs = [...Array.from({ length: 120 }, (_, i) => ({ id: 900 + i, name: "servers / mixed-1", conclusion: null })), { id: 5, name: "servers / mixed-1", conclusion: "failure" }];
    const api = async (path: string) => {
      if (path === "repos/o/r/actions/jobs/5/logs") return scenario;
      const page = Number(/^repos\/o\/r\/actions\/runs\/1\/attempts\/1\/jobs\?per_page=100&page=(\d+)$/.exec(path)![1]);
      return JSON.stringify({ jobs: jobs.slice((page - 1) * 100, page * 100) });
    };
    expect(await loadFailedJobs(api, "o/r", [run(1)])).toEqual([{ run: { ...run(1), failedAttempt: 1 }, job: "servers / mixed-1", tests: parseFailedTests(scenario) }]);
  });
});

describe("selection", () => {
  it("counts failed runs and runs that passed after a rerun", () => {
    expect([run(1), run(2, { attempt: 1 }), run(3, { attempt: 1, conclusion: "failure" }), run(4, { conclusion: "cancelled" })].filter(isCounted).map(({ id }) => id)).toEqual([1, 3]);
  });

  it("leaves out the summary job and isolated jobs", () => {
    expect(["servers / mixed-1", "servers / result", "servers / quarantine-mixed-1", "全件の順番待ち", "check"].filter((name) => isFailedJob({ name, conclusion: "failure" }))).toEqual(["servers / mixed-1", "check"]);
    expect(isFailedJob({ name: "check", conclusion: "success" })).toBe(false);
  });

  it("reads --since as days or a time, three days by default", () => {
    const now = new Date("2026-12-24T00:00:00Z");
    const since = (...args: string[]) => parseSince(args, now).toISOString();
    expect(since()).toBe("2026-12-21T00:00:00.000Z");
    expect(since("--since", "7")).toBe("2026-12-17T00:00:00.000Z");
    expect(since("--since=2026-12-20T15:30Z")).toBe("2026-12-20T15:30:00.000Z");
    for (const args of [["--since"], ["--since", "x"], ["--since", "2026-12-25"], ["--until", "1"]]) expect(() => since(...args)).toThrow("--since");
  });

  it("splits the period into days", () => {
    expect(dayWindows(new Date("2026-12-22T12:00:00Z"), new Date("2026-12-24T00:00:00Z"))).toEqual([
      ["2026-12-22T12:00:00Z", "2026-12-23T12:00:00Z"], ["2026-12-23T12:00:00Z", "2026-12-24T00:00:00Z"]]);
  });
});

describe("issue titles", () => {
  it.each([
    ["CI: advancement-conditions の kill_arrow で落ちる", "packages/runtime-host/src/advancement-conditions.servers.test.ts", true],
    ["CI: damage.servers.test.ts の applyDamage", "poc/damage/damage.servers.test.ts", true],
    ["damage の設計", "poc/damage/damage.servers.test.ts", false],
    ["CI: poc/copper-golem/java.servers.test.ts が落ちる", "poc/copper-golem/java.servers.test.ts", true],
    ["CI: poc/copper-golem/java.servers.test.ts が落ちる", "poc/other/java.servers.test.ts", false],
    ["CI: poc/copper-golem/java.servers.test.ts が落ちる", "packages/runtime-host/src/copper-golem.servers.test.ts", false],
    ["CI の揺れ: potions.servers の Java 1.20.4 の照合", "packages/runtime-host/src/potions.servers.test.ts", true],
    ["テスト: poc/mob-events が 2 回落ちた", "poc/mob-events/mob-events.servers.test.ts", true],
    ["テスト: world-generated-structures/load.servers.test.ts の期待値が古い", "poc/world-generated-structures/load.servers.test.ts", true],
    ["テスト: poc/mob-events-extra が落ちた", "poc/mob-events/mob-events.servers.test.ts", false],
    ["CI: entity-age-extra が落ちる", "poc/entity-age/entity-age.servers.test.ts", false],
  ])("%s / %s", (title, file, expected) => expect(mentions(title, { file, test: "x" })).toBe(expected));

  it("matches a scenario by its ID, not by the shared test file", () => {
    const test = parseFailedTests(scenario)[0]!;
    expect(mentions("シナリオ decorated-pot が揺れる", test)).toBe(true);
    expect(mentions("scenarios.servers.test.ts を分ける", test)).toBe(false);
  });
});

describe("report", () => {
  const [pot] = parseFailedTests(scenario);
  const [bedrock] = parseFailedTests(golem);
  const runs = [run(1, { branch: "a" }), run(2, { branch: "a" }), run(3, { event: "push", branch: "main", conclusion: "failure", attempt: 1 }), run(4), run(5, { attempt: 1 })];
  const jobs: FailedJob[] = [
    { run: runs[3]!, job: "servers / mixed-1", tests: [bedrock!] },
    ...[2, 0, 1].map((index) => ({ run: runs[index]!, job: "servers / mixed-2", tests: [pot!] })),
    { run: runs[3]!, job: "servers / mixed-3", tests: [], note: "ログを取得できない: HTTP 404" },
  ];
  const report = (quarantine = none as Parameters<typeof formatReport>[3], titles: Parameters<typeof formatReport>[4] = []) =>
    formatReport(new Date("2026-12-20T15:30:00Z"), runs, jobs, quarantine, titles);

  it("sorts by count and shows PRs, first and last times and runs", () => {
    const rows = report().split("\n").filter((line) => /^\| (シナリオ|`)/.test(line));
    expect(rows).toEqual([
      "| シナリオ `datapack/decorated-pot`: java matches the golden data | 3 | 2 | 1 | 1 | 2026-12-21T01:00Z | 2026-12-21T03:00Z | **追跡なし** | [1](https://example.test/runs/1/attempts/1) [2](https://example.test/runs/2/attempts/1) [3](https://example.test/runs/3/attempts/1) |",
      "| `poc/copper-golem/bedrock.servers.test.ts`: records what stable scripts and commands can do with a copper golem | 1 | 1 | 1 | 0 | 2026-12-21T04:00Z | 2026-12-21T04:00Z | **追跡なし** | [4](https://example.test/runs/4/attempts/1) |",
    ]);
    expect(report()).toContain("CI 5 件のうち、再実行で通った 3 件と失敗で終わった 1 件");
    expect(report()).toContain("servers / mixed-3（ログを取得できない: HTTP 404）");
  });

  it("links the attempt that ran the tests after waiting for its turn (#1689)", () => {
    const text = formatReport(new Date("2026-12-20T15:30:00Z"), runs, [{ run: { ...runs[0]!, failedAttempt: 2 }, job: "servers / mixed-1", tests: [pot!] }], none, []);
    expect(text).toContain("[1](https://example.test/runs/1/attempts/2)");
  });

  it("marks isolated tests and open issues", () => {
    const text = report({ files: { "poc/copper-golem/bedrock.servers.test.ts": 1189 }, scenarios: { "datapack/decorated-pot": 1230 } }, [{ number: 1230, title: "decorated-pot が揺れる" }]);
    expect(text).toContain("| 隔離 #1230、Issue #1230 |");
    expect(text).toContain("| 隔離 #1189 |");
    expect(text).not.toContain("追跡なし");
  });

  it("tells an issue closed after the last failure from one that failed again (#2290)", () => {
    const closed = (number: number, closedAt: string) => ({ number, title: "decorated-pot が揺れる", closedAt });
    const old = closed(7, "2026-12-21T02:30:00Z");
    expect(report(none, [old])).toContain("| **閉じた後に再発** #7（2026-12-21T02:30Z に閉じた） |");
    const fixed = report(none, [old, closed(8, "2026-12-21T05:00:00Z")]);
    expect(fixed).toContain("| 対応済み #8（2026-12-21T05:00Z に閉じた） |");
    expect(fixed).not.toContain("#7");
    expect(report(none, [closed(8, "2026-12-21T05:00:00Z"), { number: 9, title: "decorated-pot が揺れる" }])).toContain("| Issue #9 |");
  });

  it("separates what needs action from tracked rows and failures of a single PR (#2290)", () => {
    const own = run(6, { conclusion: "failure" });
    const tests = parseFailedTests(" FAIL  tools/own.test.ts > breaks");
    const text = formatReport(new Date("2026-12-20T15:30:00Z"), [...runs, own], [...jobs, { run: own, job: "check", tests }], none,
      [{ number: 8, title: "decorated-pot が揺れる", closedAt: "2026-12-21T05:00:00Z" }]);
    const [, action, tracked, single] = text.split(/^## /m);
    expect(action).toMatch(/^対応が要る.*：1 件\n[^]*copper-golem/);
    expect(tracked).toMatch(/^対応済みか追跡中：1 件\n[^]*decorated-pot/);
    expect(single).toMatch(/^1 本の PR だけ.*：1 件\n[^]*own\.test\.ts/);
  });

  it("loads open issues and issues closed as completed, without pull requests", async () => {
    const issue = (number: number, rest = {}) => ({ number, title: `t${number}`, closed_at: null, state_reason: null, ...rest });
    const closed = { closed_at: "2026-12-21T05:00:00Z", state_reason: "completed" };
    const api = async (path: string) => JSON.stringify(!path.endsWith("&page=1") ? [] : path.includes("state=open") ? [issue(1), issue(2, { pull_request: {} })]
      : [issue(3, closed), issue(4, { ...closed, state_reason: "not_planned" }), issue(5, { ...closed, pull_request: {} })]);
    expect(await loadIssues(api, "o/r", new Date("2026-12-10T00:00:00Z"))).toEqual([{ number: 1, title: "t1" }, { number: 3, title: "t3", closedAt: closed.closed_at }]);
  });

  it("marks an isolated playtest by its scenario ID", () => {
    const tests = parseFailedTests(" FAIL  packages/bridge/src/playtest.servers.test.ts > playtest maps > convert/remembered-facing: buttons survive conversion and pressing them matches Java");
    const text = (playtests: Record<string, number>) =>
      formatReport(new Date("2026-12-20T15:30:00Z"), runs, [{ run: runs[0]!, job: "servers / mixed-1", tests }], { files: {}, scenarios: {}, playtests }, []);
    expect(text({ "convert/remembered-facing": 1437 })).toContain("| 隔離 #1437 |");
    expect(text({ "convert/other": 1437 })).toContain("追跡なし");
  });
});
