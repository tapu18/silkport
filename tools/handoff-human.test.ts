import { expect, it } from "vitest";
import type { ActionResult, MoveRoute, PlayerAction } from "../packages/bridge/src/probe-contract.ts";
import { humanColumn, humanMarkdown, sceneNames, summarizeHuman, type HumanGap } from "./handoff-human.ts";

type Step = [action: object, result: Partial<ActionResult>, gaps?: HumanGap[]];
const at = [1, 64, 1], found: MoveRoute = { from: [0.5, 64, 0.5], way: "found" }, none: MoveRoute = { ...found, way: "none" };
const build = (steps: Step[]) => ({
  file: "a.mcworld", actions: steps.map(([action]) => ({ ticks: 1, ...action }) as PlayerAction),
  results: steps.map(([, result], index): ActionResult => ({ index, done: true, stopped: false, runTick: { ticks: 1, max: 1, over50: 0 }, started: 0, failedLines: {}, ...result })),
});

it("操作の種類ごとに、人の条件を通らない点を見分ける (#1866)", () => {
  const steps: Step[] = [
    [{ do: "move", to: at }, { route: found }, []],
    [{ do: "move", to: at }, { route: none }, ["travel"]],
    [{ do: "move", to: at }, {}, ["travel"]],
    // The work had taken the player there, or had not.
    [{ do: "wait" }, { position: [1.5, 64, 1.5] }],
    [{ do: "move", to: at, route: false }, { position: [90, 64, 1] }, []],
    [{ do: "move", to: at, route: false }, {}, ["travel"]],
    [{ do: "stand", at, hold: 1 }, { route: found }, []],
    [{ do: "stand", at, hold: 1 }, {}, ["travel"]],
    [{ do: "walk", to: at }, {}, []],
    [{ do: "press", at }, { input: { ray: true } }, []],
    [{ do: "press", at }, { input: { ray: false } }, ["sight"]],
    [{ do: "press", at }, {}, ["sight"]],
    [{ do: "left_click", at }, { input: { ray: false, blocked: "minecraft:glass", far: true } }, ["sight", "distance"]],
    // Handing the click over is the same for every interaction, and counted elsewhere.
    [{ do: "right_click", at }, { input: { injected: true } }, []],
    [{ do: "right_click", tag: "demo" }, { input: {} }, ["answer"]],
    [{ do: "use", at, face: "up" }, { input: {} }, []],
    [{ do: "break", at }, { input: { blocked: "minecraft:glass" } }, ["sight"]],
    [{ do: "hit", type: "a" }, { input: { far: true } }, ["distance"]],
    [{ do: "put", at, item: "a", count: 1 }, { input: {} }, ["screen"]],
    [{ do: "take", at, item: "a", count: 1 }, { input: { blocked: "minecraft:glass" } }, ["sight", "screen"]],
    [{ do: "craft", at, uses: {}, item: "a", count: 1 }, { input: {} }, ["screen"]],
    [{ do: "pack", item: "a", count: 1 }, {}, ["screen"]],
    [{ do: "look", at }, {}, []],
    [{ do: "look", entity: "@e" }, { input: { blocked: "minecraft:glass" } }, ["sight"]],
    [{ do: "crawl", on: true }, {}, ["pose"]],
    [{ do: "crawl", on: false }, {}, []],
    [{ do: "hold", item: "a", when: [{ at, block: "a" }] }, {}, ["answer"]],
    // No operation of the player, or nothing was done
    [{ do: "expect", at, block: "a", when: [{ at, block: "a" }] }, {}],
    [{ do: "press", at, when: [{ at, block: "a" }] }, { skipped: true }],
    [{ do: "press", at }, { done: false, error: "too far" }],
  ];
  const { actions, results } = build(steps), names = { sight: "視線", distance: "距離", travel: "移動", answer: "情報", screen: "画面", pose: "姿勢" };
  expect(actions.map((_, i) => humanColumn(actions, results, i))).toEqual(steps.map(([, , gaps]) => gaps ? gaps.map((gap) => names[gap]).join("、") || "○" : "—"));
  // Not reached
  expect(humanColumn(actions, [], 0)).toBe("—");
});

it("場面ごとに、人の条件を通らない操作を数える (#1866)", () => {
  const world = build([
    [{ do: "jump" }, {}],
    [{ do: "press", at, label: "謎1 ボタン" }, { input: { ray: true } }], [{ do: "jump", label: "跳ぶ" }, {}], [{ do: "expect", at, block: "a", label: "謎1 解けた" }, {}],
    [{ do: "press", at, label: "謎|2 ボタン" }, { input: { ray: false } }], [{ do: "take", at, item: "a", count: 1 }, { input: { blocked: "a" } }], [{ do: "jump" }, {}],
    [{ do: "wait", label: "謎3 待つ" }, {}],
  ]);
  expect(summarizeHuman(world.actions, world.results)).toEqual({ operations: 6, unmet: 2, scenes: [
    { name: "（最初）", operations: 1, unmet: 0, gaps: {} }, { name: "謎1", operations: 2, unmet: 0, gaps: {} },
    { name: "謎|2", operations: 3, unmet: 2, gaps: { sight: 2, screen: 1 } },
  ] });
  const text = humanMarkdown([world]);
  expect(text).toContain("| a.mcworld | 3 | 1 | 6 | 4 | 2 | 2 | 0 | 0 | 0 | 1 | 0 |");
  expect(text).toContain("| a.mcworld | 謎1 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |");
  expect(text).toContain("| a.mcworld | 謎\\|2 | 3 | 1 | 2 | 2 | 0 | 0 | 0 | 1 | 0 |");
  expect(humanMarkdown([{ ...world, results: [] }])).toEqual([]);
  // `scene` goes before the labels, for the whole work.
  expect(sceneNames(build([[{ do: "jump", label: "a b" }, {}], [{ do: "jump", scene: "庭" }, {}], [{ do: "jump", label: "c d" }, {}]]).actions)).toEqual(["（最初）", "庭", "庭"]);
});
