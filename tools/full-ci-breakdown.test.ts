import { describe, expect, it } from "vitest";
import { compare, median, ranJobs, readSeconds, running, simulate, type Job } from "./full-ci-breakdown.ts";

const job = (over: Partial<Job>): Job => ({
  id: 1, run_id: 1, name: "servers / mixed-1", created_at: "2027-01-01T00:00:00Z", started_at: "2027-01-01T00:01:00Z",
  completed_at: "2027-01-01T00:11:00Z", conclusion: "success", runner_name: "GitHub Actions 1", ...over,
});

describe("full CI breakdown (#2180)", () => {
  it("reads scenarios and playtests by ID and other tests by file", () => {
    const log = [
      " ✓ packages/bridge/src/scenario/scenarios.servers.test.ts (2 tests) 30000ms",
      "   ✓ scenario scores/a (2)", "     ✓ java matches the golden data 12000ms", "     ✓ bedrock matches the golden data 18000ms",
      " ✓ poc/launcher/launcher.servers.test.ts (1 test) 7000ms",
    ].map((line) => `2027-01-01T00:00:00.0000000Z ${line}`).join("\n");
    expect(Object.fromEntries(readSeconds([log]))).toEqual({ "java scores/a": 12, "bedrock scores/a": 18, "file poc/launcher/launcher.servers.test.ts": 7 });
  });

  it("compares medians, and leaves a side without any measurement undefined", () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
    const runs = [10, 30, 20].map((seconds) => new Map([["file a", seconds]]));
    expect(compare(runs, [new Map([["file a", 25], ["file b", 5]])])).toEqual([
      { key: "file a", before: 20, after: 25 }, { key: "file b", before: undefined, after: 5 },
    ]);
  });

  it("counts only jobs that got a runner, once", () => {
    const ran = ranJobs([
      job({}), job({ id: 2 }), // 再実行で引き継いだ写し
      job({ name: "skipped", conclusion: "skipped" }),
      // 載る前に取り消したジョブ。started_at から取り消しまで動いていたように見える
      job({ name: "never ran", conclusion: "cancelled", runner_name: "", started_at: "2027-01-01T00:00:00Z" }),
      job({ name: "running", completed_at: null }),
    ]);
    expect(ran.map(({ id }) => id)).toEqual([1]);
    const at = (time: string) => running(ran, Date.parse(time));
    expect([at("2027-01-01T00:00:30Z"), at("2027-01-01T00:01:00Z"), at("2027-01-01T00:11:00Z")]).toEqual([0, 1, 0]);
  });

  it("replays full runs in another form (#2235)", () => {
    const pr = (at: number, count: number) => ({ main: false, at, jobs: Array<number>(count).fill(10) });
    const form = { parallel: 20, limit: 2, besideMain: 2 };
    // 3 件目は、先の 2 件のどちらかが終わるまで待つ
    expect(simulate([pr(0, 10), pr(1, 10), pr(2, 10)], [], form)).toEqual([{ start: 0, end: 10 }, { start: 1, end: 11 }, { start: 10, end: 20 }]);
    expect(simulate([pr(0, 20)], [], { ...form, parallel: 8 })).toEqual([{ start: 0, end: 30 }]);
    // 全件以外のジョブが枠を使う間は、残りの枠だけで流す
    expect(simulate([pr(0, 20)], Array.from({ length: 10 }, () => ({ start: 0, end: 15 })), form)).toEqual([{ start: 0, end: 20 }]);
    // main の全件は順番を待たず 12 本まで。その間の PR は besideMain 件まで
    const main = { main: true, at: 0, jobs: Array<number>(24).fill(10) };
    expect(simulate([main, pr(0, 8), pr(0, 8)], [], { parallel: 8, limit: 2, besideMain: 1 })).toEqual([{ start: 0, end: 20 }, { start: 0, end: 10 }, { start: 10, end: 20 }]);
  });
});
