// 理由が指す Issue がすべて閉じている knownDiffs・bedrockPending を表にする（読み取り専用、#2026）。
//   npm run known-diffs
// シナリオのファイルと GitHub の Issue は変更しない。認証には gh を使う。
import { execFileSync } from "node:child_process";
import { loadScenarios } from "../packages/bridge/src/scenario/load.ts";
import { reasonCodes, reasonIssues, reasonTables } from "../packages/bridge/src/scenario/reasons.ts";

export type Reason = { scenario: string; kind: "knownDiffs" | "bedrockPending"; path?: string; reason: string };
/** 番号 → 開いているか。PR の番号や存在しない番号は入らない */
export type IssueStates = ReadonlyMap<number, boolean>;

export function collectReasons(scenarios: { id: string; knownDiffs?: Record<string, string>; bedrockPending?: string }[]): Reason[] {
  return scenarios.flatMap(({ id, knownDiffs, bedrockPending }) => [
    ...Object.entries(knownDiffs ?? {}).map(([path, reason]): Reason => ({ scenario: id, kind: "knownDiffs", path, reason })),
    ...(bedrockPending === undefined ? [] : [{ scenario: id, kind: "bedrockPending", reason: bedrockPending } satisfies Reason]),
  ]);
}

/** 番号があり、開いている Issue が 1 つもない理由。番号がなく警告コードだけの理由は入らない */
export const withoutOpenIssue = (reasons: Reason[], states: IssueStates): Reason[] =>
  reasons.filter(({ reason }) => reasonIssues(reason).length && !reasonIssues(reason).some((issue) => states.get(issue)));

/** 差が残ると決めてある根拠。BE を実行できない理由（bedrockPending）には当てはまらない */
const settledBy = ({ kind, reason }: Reason): string[] => kind === "knownDiffs" ? [...reasonCodes(reason), ...reasonTables(reason)] : [];

const cell = (text: string) => text.replaceAll("|", "\\|");

export function formatReport(reasons: Reason[], states: IssueStates): string {
  const closed = withoutOpenIssue(reasons, states);
  const count = (kind: Reason["kind"]) => reasons.filter((one) => one.kind === kind).length;
  const lines = [`knownDiffs ${count("knownDiffs")} 件と bedrockPending ${count("bedrockPending")} 件のうち、理由の Issue がすべて閉じているもの：${closed.length} 件`];
  const section = (title: string, list: Reason[]) => {
    if (!list.length) return;
    // 同じシナリオの同じ理由は 1 行にまとめる
    const rows = new Map<string, Reason[]>();
    for (const one of list) {
      const key = JSON.stringify([one.scenario, one.kind, one.reason]);
      rows.set(key, [...rows.get(key) ?? [], one]);
    }
    lines.push("", `## ${title}（${list.length} 件）`, "", "| シナリオ | 項目 | Issue | 根拠 | 理由 |", "| --- | --- | --- | --- | --- |");
    for (const group of rows.values()) {
      const [first] = group as [Reason];
      const items = group.map(({ path }) => path === undefined ? "bedrockPending" : `\`${path}\``).join("、");
      const issues = reasonIssues(first.reason).map((issue) => `#${issue}${states.has(issue) ? "" : "（Issue にない）"}`).join(" ");
      lines.push(`| ${[first.scenario, items, issues, settledBy(first).join("、") || "—", first.reason].map(cell).join(" | ")} |`);
    }
  };
  section("受け持ちが要る（警告コードも互換表の場所もない）", closed.filter((one) => !settledBy(one).length));
  section("恒久の差（警告コードか互換表の場所がある）", closed.filter((one) => settledBy(one).length));
  return lines.join("\n") + "\n";
}

if (import.meta.main) {
  if (process.argv.length > 2) {
    console.error("使い方: npm run known-diffs（引数はない）");
    process.exit(2);
  }
  const issues = JSON.parse(execFileSync("gh", ["issue", "list", "--state", "all", "--limit", "10000", "--json", "number,state"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as { number: number; state: string }[];
  process.stdout.write(formatReport(collectReasons(loadScenarios()), new Map(issues.map(({ number, state }) => [number, state === "OPEN"]))));
}
