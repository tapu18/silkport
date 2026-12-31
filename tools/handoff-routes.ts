import type { ActionResult, MoveRoute, PlayerAction } from "../packages/bridge/src/probe-contract.ts";

/** Which of a work's moves a player could not simply have walked, for a person to look at (#1787). */
export interface RouteSummary {
  counts: Record<MoveRoute["way"] | "marked" | "unsearched", number>;
  /** Moves without a way, those between the same two blocks once, in the order of the steps. */
  places: { steps: number[]; way: "none" | "far" | "air"; from: MoveRoute["from"]; to: MoveRoute["from"]; end?: MoveRoute["end"]; label?: string }[];
}

export function summarizeRoutes(actions: readonly PlayerAction[], results: readonly ActionResult[]): RouteSummary {
  const counts: RouteSummary["counts"] = { found: 0, none: 0, far: 0, air: 0, dimension: 0, marked: 0, unsearched: 0 };
  const places = new Map<string, RouteSummary["places"][number]>();
  for (const [i, action] of actions.entries()) {
    const result = results[i];
    if (action.do !== "move" || !result || result.skipped) continue;
    if (action.route === false) { counts.marked++; continue; }
    const { route } = result;
    if (!route) { counts.unsearched++; continue; }
    const { from, way, end } = route;
    counts[way]++;
    if (way === "found" || way === "dimension") continue;
    const key = [way, ...[...from, ...action.to].map(Math.floor)].join(" "), known = places.get(key);
    if (known) known.steps.push(i + 1);
    else places.set(key, { steps: [i + 1], way, from, to: action.to, ...(end && { end }), ...(action.label && { label: action.label }) });
  }
  return { counts, places: [...places.values()] };
}

const names = { found: "経路あり", none: "経路なし", far: "16 ブロックより遠い", air: "空中から", dimension: "別のディメンション", marked: "仕掛けで移る（印）", unsearched: "調べられず" } as const;
const ways = Object.keys(names) as (keyof typeof names)[];

/** The section of `handoff.md`. It names places of the works, so it stays on the host. */
export function routeMarkdown(worlds: readonly { file: string; actions: readonly PlayerAction[]; results: readonly ActionResult[] }[]): string[] {
  const all = worlds.map(({ file, actions, results }) => ({ file, ...summarizeRoutes(actions, results) }));
  if (!all.some(({ counts }) => ways.some((way) => counts[way]))) return [];
  const cell = (text: string) => text.replaceAll("|", "\\|");
  const rows = ["", "## 移動の経路", "",
    "`move` の直前の位置から行き先まで、歩いて行ける経路が見つかったか。隙間を跳ぶ・はしご・伏せる・閉じた扉・4 ブロック以上の落下は「経路なし」になるので、不具合の一覧ではなく、人が歩いて確かめる場所の一覧。経路ありにならなかった移動は、上の「人の条件」にも数える。", "",
    `| ワールド | ${ways.map((way) => names[way]).join(" | ")} | 下の一覧の行 |`, `| --- |${" ---: |".repeat(ways.length + 1)}`,
    ...all.map(({ file, counts, places }) => `| ${file} | ${ways.map((way) => counts[way]).join(" | ")} | ${places.length} |`)];
  if (all.some(({ places }) => places.length)) {
    rows.push("", "同じ 2 か所の間の移動は 1 行にまとめた。「途中まで」は、見つかった道の終わり。", "",
      "| ワールド | # | 経路 | 直前の位置 | 行き先 | 水平の距離 | 高さの差 | 途中まで | 説明 |", "| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |");
    for (const { file, places } of all) for (const { steps, way, from, to, end, label } of places) {
      rows.push(`| ${file} | ${steps.join("、")} | ${names[way]} | ${from.join(" ")} | ${to.join(" ")} | ${Math.hypot(to[0] - from[0], to[2] - from[2]).toFixed(1)} | ${(to[1] - from[1]).toFixed(1)} | ${end?.join(" ") ?? "—"} | ${cell(label ?? "")} |`);
    }
  }
  return rows;
}
