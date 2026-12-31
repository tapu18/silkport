import type { ActionResult, PlayerAction } from "../packages/bridge/src/probe-contract.ts";

/** How often the inputs of a work's operations got past what a player's line of sight meets (#1837). */
export interface InputSummary {
  /** Presses and clicks that were done. */
  presses: number;
  clicks: number;
  /** Presses that the ray did not do, clicks with something in the way, and clicks handed to the runtime. */
  missed: number;
  blocked: number;
  injected: number;
  /** What was in the way, by Bedrock type. A press without one is not here. */
  missedBy: Record<string, number>;
  blockedBy: Record<string, number>;
}

export function summarizeInputs(actions: readonly PlayerAction[], results: readonly ActionResult[]): InputSummary {
  const summary: InputSummary = { presses: 0, clicks: 0, missed: 0, blocked: 0, injected: 0, missedBy: {}, blockedBy: {} };
  const add = (counts: Record<string, number>, type: string | undefined) => { if (type) counts[type] = (counts[type] ?? 0) + 1; };
  for (const [i, action] of actions.entries()) {
    const input = results[i]?.input;
    if (!input) continue;
    if (action.do === "press") {
      summary.presses++;
      if (!input.ray) { summary.missed++; add(summary.missedBy, input.blocked); }
    } else if (action.do === "right_click" || action.do === "left_click") {
      summary.clicks++;
      if (input.blocked) { summary.blocked++; add(summary.blockedBy, input.blocked); }
      if (input.injected) summary.injected++;
    }
  }
  return summary;
}

/** The counts of `handoff.md`. They name no place of the works. */
export function inputMarkdown(worlds: readonly { file: string; actions: readonly PlayerAction[]; results: readonly ActionResult[] }[]): string[] {
  const all = worlds.map(({ file, actions, results }) => ({ file, ...summarizeInputs(actions, results) }));
  if (!all.some(({ presses, clicks }) => presses || clicks)) return [];
  const by = (n: number, counts: Record<string, number>) => {
    const types = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([type, count]) => `${type.replace(/^minecraft:/, "")} ${count}`);
    return n + (types.length ? `（${types.join("、")}）` : "");
  };
  return ["", "### 光線を通らない入力", "",
    "`press` とクリックのうち、擬似プレイヤーの目からの光線では相手に届かず、GameTest の入力やランタイムへの受け渡しで通した件数。行えた操作だけを数える。判定に使うのは上の「人の条件」。括弧は、相手より先に当たったものの種類。実クライアントでの結果ではない。", "",
    "| ワールド | `press` | 光線では届かなかった `press` | クリック | 視線がさえぎられたクリック | ランタイムへ直接渡したクリック |", "| --- | ---: | --- | ---: | --- | ---: |",
    ...all.map((w) => `| ${w.file} | ${w.presses} | ${by(w.missed, w.missedBy)} | ${w.clicks} | ${by(w.blocked, w.blockedBy)} | ${w.injected} |`)];
}
