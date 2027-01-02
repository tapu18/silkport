// 実機テスト（*.servers.test.ts）を CI の並列ジョブに割り当てる。
// 使い方: node tools/server-test-groups.ts <グループ名>   → そのグループのテストファイルを空白区切りで出す
//         node tools/server-test-groups.ts --list        → グループ名と割り当てを表示する
//
// どのグループにも当てはまらないテストは "misc" に入る。新しいテストが割り当て漏れで実行されないことはない。
// CI の動的な matrix は tools/server-test-plan.ts で作る。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Java 版・BDS そのものの挙動や負荷を測るだけで、製品のコード（core・converter・runtime-host）を動かさない PoC（#1215）。
 * 製品の変更では結果が変わらないので、選ぶ条件を server-test-plan.ts で分ける。
 * 一覧は server-test-measurements.json。ロジックと分け、一覧への追加だけの PR で全件を流さない（#2233）。
 * 載せてよいかは server-test-plan.test.ts が確かめる。載せていない PoC は通常の全件に入る。
 * パックの依存に書く SCRIPT_API_VERSION（@je2be/converter の固定版の定数）だけは読んでよい。版の変更は計測の前提として扱う（#1278）。
 */
export const MEASUREMENT_TESTS = JSON.parse(readFileSync(new URL("./server-test-measurements.json", import.meta.url), "utf8")) as string[];

/** グループ名 → 対象のパス（先頭一致、上が優先）。ジョブへの割り当ては server-test-plan.ts が所要時間で決め、grammar だけ別のジョブに分ける */
export const GROUPS: Record<string, string[]> = {
  // 正解データのシナリオ。CI ではこのファイルだけシナリオ ID で分割する。
  scenarios: ["packages/bridge/src/scenario/scenarios.servers.test.ts"],
  // 変換シナリオのボタン操作。scenarios と同じく CI ではシナリオ ID で分割する（#655）。
  playtest: ["packages/bridge/src/playtest.servers.test.ts"],
  grammar: ["packages/bridge/src/versioned-grammar"],
  bridge: ["packages/"],
  measurement: MEASUREMENT_TESTS,
  // 上のどれにも当てはまらないもの（poc/ など）
  misc: [],
};

function findTests(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return findTests(p);
    return name.endsWith(".servers.test.ts") ? [relative(root, p)] : [];
  });
}

export function assign(): Record<string, string[]> {
  const tests = [...findTests(join(root, "packages")), ...findTests(join(root, "poc"))].sort();
  const out: Record<string, string[]> = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, []]));
  for (const t of tests) {
    const group = Object.entries(GROUPS).find(([, prefixes]) => prefixes.some((p) => t.startsWith(p)))?.[0] ?? "misc";
    out[group]!.push(t);
  }
  return out;
}

if (import.meta.main) {
  const arg = process.argv[2];
  if (arg === "--list") {
    for (const [group, files] of Object.entries(assign())) console.log(`${group}:\n${files.map((file) => `  ${file}`).join("\n")}`);
  } else if (arg && Object.hasOwn(GROUPS, arg)) {
    console.log(assign()[arg]!.join(" "));
  } else {
    console.error(`usage: node tools/server-test-groups.ts <${Object.keys(GROUPS).join("|")}|--list>`);
    process.exit(2);
  }
}
