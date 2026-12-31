import { expect, it } from "vitest";
import { collectReasons, formatReport, withoutOpenIssue } from "./known-diffs.ts";

const states = new Map([[1, true], [2, false], [3, false]]);
const reasons = collectReasons([
  { id: "a/open", knownDiffs: { "scores.t.#a": "残りは #1（調査は #2）" } },
  { id: "a/closed", knownDiffs: { "scores.t.#a": "BE にない（#2）", "scores.t.#b": "BE にない（#2）", "scores.t.#c": "別の理由 | #3 と #99" } },
  { id: "a/settled", knownDiffs: { "blocks.1,2,3": "警告 CMD_STAND_PITCH（#2）", "blocks.1,2,4": "恒久の差：docs/compatibility/commands.md（#3）", "blocks.1,2,5": "警告 CMD_STAND_PITCH" } },
  { id: "a/pending", bedrockPending: "CMD_STAND_PITCH の実装待ち（#3）" },
  { id: "a/none" },
]);

it("lists only the reasons whose Issues are all closed (#2026)", () => {
  expect(withoutOpenIssue(reasons, states).map(({ scenario, path }) => `${scenario} ${path ?? ""}`)).toEqual([
    "a/closed scores.t.#a", "a/closed scores.t.#b", "a/closed scores.t.#c", "a/settled blocks.1,2,3", "a/settled blocks.1,2,4", "a/pending ",
  ]);
});

it("separates the settled differences from those that need an owner", () => {
  expect(formatReport(reasons, states)).toBe(`knownDiffs 7 件と bedrockPending 1 件のうち、理由の Issue がすべて閉じているもの：6 件

## 受け持ちが要る（警告コードも互換表の場所もない）（4 件）

| シナリオ | 項目 | Issue | 根拠 | 理由 |
| --- | --- | --- | --- | --- |
| a/closed | \`scores.t.#a\`、\`scores.t.#b\` | #2 | — | BE にない（#2） |
| a/closed | \`scores.t.#c\` | #3 #99（Issue にない） | — | 別の理由 \\| #3 と #99 |
| a/pending | bedrockPending | #3 | — | CMD_STAND_PITCH の実装待ち（#3） |

## 恒久の差（警告コードか互換表の場所がある）（2 件）

| シナリオ | 項目 | Issue | 根拠 | 理由 |
| --- | --- | --- | --- | --- |
| a/settled | \`blocks.1,2,3\` | #2 | CMD_STAND_PITCH | 警告 CMD_STAND_PITCH（#2） |
| a/settled | \`blocks.1,2,4\` | #3 | docs/compatibility/commands.md | 恒久の差：docs/compatibility/commands.md（#3） |
`);
});

it("prints only the count when every Issue is open", () => {
  expect(formatReport(reasons.slice(0, 1), states)).toBe("knownDiffs 1 件と bedrockPending 0 件のうち、理由の Issue がすべて閉じているもの：0 件\n");
});
