// シナリオの knownDiffs・bedrockPending の理由から、受け持ちの Issue 番号と警告コードを読む（#584・#2026）。
// CI の計画（tools/server-test-plan.ts）は npm ci の前に load.ts を読むので、npm のパッケージと変換器を import しない。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "../paths.ts";

/** 理由が指す Issue 番号。重複は除く */
export const reasonIssues = (reason: string): number[] => [...new Set([...reason.matchAll(/#(\d+)/g)].map((m) => Number(m[1])))];

let listed: Set<string> | undefined;
/** 変換レポートの警告コードの一覧。変換器の reportCodes() から生成した表を読む（一致は reasons.test.ts で確かめる） */
export function warningCodes(): Set<string> {
  return listed ??= new Set([...readFileSync(join(repoRoot, "docs/compatibility/warnings.md"), "utf8").matchAll(/^\| `([A-Z0-9_]+)` \|/gm)].map((m) => m[1]!));
}

/** 理由にある、製品の一覧に載っている警告コード */
export const reasonCodes = (reason: string): string[] => [...new Set(reason.match(/[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+/g) ?? [])].filter((code) => warningCodes().has(code));

/** 理由が指す互換表（docs/compatibility/ のファイル） */
export const reasonTables = (reason: string): string[] => [...new Set(reason.match(/docs\/compatibility\/[\w-]+\.md/g) ?? [])];
