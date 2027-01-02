// 版上げで Java の正解データを記録し直す範囲を、CI の並列ジョブに分ける（#994、docs/workflow.md「サーバー・API の版上げ」）。
// 使い方: node tools/record-goldens.ts   → GITHUB_OUTPUT に matrix を書く（なければ表示する）
//
// シナリオは、記録の版（java）が固定版と違うものだけを選ぶ。途中まで取り込んだ後の再実行は、残りだけになる。
// JE2BE_JAVA_VERSION（旧版）があれば、java の指定がないシナリオを全部選び、ほかのテストは選ばない（#2237）。
// ほかのテストは JE2BE_RECORD を読むもの全部。結果の差分は作業者が確かめてから取り込む。
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "../packages/bridge/src/paths.ts";
import { loadScenarios, readGolden } from "../packages/bridge/src/scenario/load.ts";
import { assign } from "./server-test-groups.ts";

export interface RecordJob { name: string; files: string[]; scenarios: string[] }

const split = <T>(items: T[], size: number): T[][] => {
  const count = Math.ceil(items.length / size);
  return Array.from({ length: count }, (_, shard) => items.filter((_, i) => i % count === shard));
};

export function recordJobs(suite: string, scenarios: string[], files: string[], sizes = { scenarios: 30, files: 6 }): RecordJob[] {
  return [
    ...split(scenarios, sizes.scenarios).map((ids, i) => ({ name: `scenarios-${i + 1}`, files: [suite], scenarios: ids })),
    ...split(files, sizes.files).map((paths, i) => ({ name: `files-${i + 1}`, files: paths, scenarios: [] })),
  ];
}

/** 旧版の Java で流すシナリオ。java を書いたシナリオは自分の版でしか流さないので外す */
export function versionJobs(suite: string, scenarios: { id: string; java?: unknown }[]): RecordJob[] {
  return recordJobs(suite, scenarios.filter((s) => !s.java).map(({ id }) => id), []);
}

if (import.meta.main) {
  const { java } = JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as { java: { version: string } };
  const groups = assign(), suite = groups.scenarios![0]!;
  const scenarios = loadScenarios(), version = process.env.JE2BE_JAVA_VERSION;
  const stale = scenarios.filter((s) => !s.java && readGolden(s)?.java !== java.version).map(({ id }) => id);
  const recording = Object.entries(groups).filter(([group]) => group !== "scenarios" && group !== "playtest").flatMap(([, paths]) => paths)
    .filter((path) => /JE2BE_RECORD|room-recording/.test(readFileSync(join(repoRoot, path), "utf8")));
  const matrix = JSON.stringify({ include: version ? versionJobs(suite, scenarios) : recordJobs(suite, stale, recording) });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${matrix}\n`);
  else console.log(matrix);
}
