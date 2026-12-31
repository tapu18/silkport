import type { ActionResult, PlayerAction } from "../packages/bridge/src/probe-contract.ts";

/**
 * What a person needs and the machine's operation did not (#1866, docs/output-validation.md「人の条件」). A step without
 * the evidence counts as well: the counts are of what was not confirmed, not of faults.
 */
const names = { sight: "視線", distance: "距離", travel: "移動", answer: "情報", screen: "画面", pose: "姿勢" } as const;
export type HumanGap = keyof typeof names;
const kinds = Object.keys(names) as HumanGap[];

export interface HumanScene {
  name: string;
  /** Operations that were done, and those of them that a person could not have done, or was not shown to be able to do, that way. */
  operations: number;
  unmet: number;
  /** One operation can lack more than one. */
  gaps: Partial<Record<HumanGap, number>>;
}
export interface HumanSummary { operations: number; unmet: number; scenes: HumanScene[] }

type Spot = readonly [x: number, y: number, z: number];
const near = (a: Spot | undefined, b: Spot) => !!a && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 1.5;

/** Undefined for a step that is no operation of the player, or was not done. */
export function humanGaps(actions: readonly PlayerAction[], results: readonly ActionResult[], index: number): HumanGap[] | undefined {
  const action = actions[index]!, result = results[index];
  if (!result?.done || result.skipped || action.do === "expect" || action.do === "wait") return undefined;
  const gaps = new Set<HumanGap>(), { input, route } = result;
  // The machine read the work's state, or an entity's tag, to choose what to do. No screen shows either.
  if (action.when || action.do === "right_click" && "tag" in action) gaps.add("answer");
  switch (action.do) {
    case "move":
      // The work was to take the player there. Then the player was there before the teleport.
      if (action.route === false ? !near(results[index - 1]?.position, action.to) : route?.way !== "found") gaps.add("travel");
      break;
    case "stand":
      if (route?.way !== "found") gaps.add("travel");
      break;
    case "put": case "take": case "craft":
      gaps.add("screen"); // falls through
    case "press": case "left_click": case "right_click": case "use": case "break": case "hit":
      if (!input || input.blocked !== undefined || input.ray === false) gaps.add("sight");
      if (input?.far) gaps.add("distance");
      break;
    case "look":
      if ("entity" in action && (!input || input.blocked !== undefined)) gaps.add("sight");
      break;
    case "pack":
      gaps.add("screen");
      break;
    case "crawl":
      if (action.on) gaps.add("pose");
      break;
  }
  return kinds.filter((kind) => gaps.has(kind));
}

/**
 * The scene of each step: the last `scene`. Without any in the work's steps, the first word of the last label that has
 * more than one, as in 「謎3 ボタン」.
 */
export function sceneNames(actions: readonly PlayerAction[]): string[] {
  const given = actions.some(({ scene }) => scene !== undefined);
  let name = "（最初）";
  return actions.map(({ scene, label }) => name = (given ? scene : /^(\S+)\s+\S/.exec(label ?? "")?.[1]) ?? name);
}

export function summarizeHuman(actions: readonly PlayerAction[], results: readonly ActionResult[]): HumanSummary {
  const scenes = new Map<string, HumanScene>();
  for (const [i, name] of sceneNames(actions).entries()) {
    const gaps = humanGaps(actions, results, i);
    if (!gaps) continue;
    const scene = scenes.get(name) ?? { name, operations: 0, unmet: 0, gaps: {} };
    scenes.set(name, scene);
    scene.operations++;
    if (gaps.length) scene.unmet++;
    for (const gap of gaps) scene.gaps[gap] = (scene.gaps[gap] ?? 0) + 1;
  }
  const all = [...scenes.values()], sum = (key: "operations" | "unmet") => all.reduce((n, scene) => n + scene[key], 0);
  return { operations: sum("operations"), unmet: sum("unmet"), scenes: all };
}

/** The cell of one operation. */
export function humanColumn(actions: readonly PlayerAction[], results: readonly ActionResult[], index: number): string {
  const gaps = humanGaps(actions, results, index);
  return gaps ? gaps.map((gap) => names[gap]).join("、") || "○" : "—";
}

/** The section of `handoff.md`. The first table names nothing of the works; the scenes' names are the steps' own. */
export function humanMarkdown(worlds: readonly { file: string; actions: readonly PlayerAction[]; results: readonly ActionResult[] }[]): string[] {
  const all = worlds.map(({ file, actions, results }) => ({ file, ...summarizeHuman(actions, results) })).filter(({ operations }) => operations);
  if (!all.length) return [];
  const cell = (text: string) => text.replaceAll("|", "\\|");
  const total = (scenes: HumanScene[], kind: HumanGap) => scenes.reduce((n, { gaps }) => n + (gaps[kind] ?? 0), 0);
  const heads = kinds.map((kind) => names[kind]).join(" | "), line = " ---: |".repeat(kinds.length);
  return ["", "## 人の条件", "",
    "行えた操作のうち、人と同じ条件で行ったものと、人の条件を通らないものの数。「通らない」は、人にできないか、できることを機械では確かめていない操作で、1 件でもある場面は判定で「未確認」に数える。内訳は 1 件が複数に入ることがある。判定・待つ・省いた操作は数えない。", "",
    "視線：手前に何かあるか、光線で届かない。距離：6 ブロック（`hit` は 3 ブロック）より遠い。移動：テレポートで、歩いて行ける経路が見つからない。情報：storage・スコア・ブロック・タグを読んで操作を選んだ。画面：容器・作業台・バンドルの画面を開かずに中身を移した。姿勢：伏せさせた。", "",
    `| ワールド | 場面 | うち未確認 | 操作 | 人と同じ条件 | 通らない | ${heads} |`, `| --- |${" ---: |".repeat(5)}${line}`,
    ...all.map(({ file, scenes, operations, unmet }) => `| ${file} | ${scenes.length} | ${scenes.filter((scene) => scene.unmet).length} | ${operations} | ${operations - unmet} | ${unmet} | ${kinds.map((kind) => total(scenes, kind)).join(" | ")} |`),
    "", "### 場面ごと", "", `| ワールド | 場面 | 操作 | 人と同じ条件 | 通らない | ${heads} |`, `| --- | --- |${" ---: |".repeat(3)}${line}`,
    ...all.flatMap(({ file, scenes }) => scenes.map((scene) => `| ${file} | ${cell(scene.name)} | ${scene.operations} | ${scene.operations - scene.unmet} | ${scene.unmet} | ${kinds.map((kind) => scene.gaps[kind] ?? 0).join(" | ")} |`))];
}
