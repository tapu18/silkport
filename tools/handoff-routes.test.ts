import { expect, it } from "vitest";
import type { ActionResult, MoveRoute, PlayerAction } from "../packages/bridge/src/probe-contract.ts";
import { routeMarkdown, summarizeRoutes } from "./handoff-routes.ts";

const move = (to: [number, number, number], more: object = {}): PlayerAction => ({ do: "move", to, ticks: 20, ...more });
const result = (index: number, route?: MoveRoute, more: object = {}): ActionResult =>
  ({ index, done: true, stopped: false, runTick: { ticks: 20, max: 1, over50: 0 }, started: 0, failedLines: {}, ...(route && { route }), ...more });
const none = (x: number): MoveRoute => ({ from: [x, 64, 0.5], way: "none", end: [4, 64, 0] });

it("移動を経路の有無で数え、経路がない所を場所ごとに 1 行にまとめる (#1787)", () => {
  const actions = [
    move([1.5, 64, 0.5]), move([6.5, 64, 0.5], { label: "足場|1" }), { do: "jump", ticks: 1 } as const, move([6.5, 64, 0.5]), move([90.5, 64, 0.5]),
    move([0.5, 64, 0.5], { route: false }), move([0.5, 64, 0.5], { when: [] }), move([2.5, 64, 0.5]), move([3.5, 64, 0.5]),
  ];
  const results = [
    result(0, { from: [0.5, 64, 0.5], way: "found" }), result(1, none(1.5)), result(2), result(3, none(1.31)), result(4, { from: [6.5, 64, 0.5], way: "far" }),
    result(5), result(6, undefined, { skipped: true }), result(7),
  ];
  const { counts, places } = summarizeRoutes(actions, results);
  expect(counts).toEqual({ found: 1, none: 2, far: 1, air: 0, dimension: 0, marked: 1, unsearched: 1 });
  expect(places.map(({ steps, way }) => [steps, way])).toEqual([[[2, 4], "none"], [[5], "far"]]);
  const text = routeMarkdown([{ file: "a.mcworld", actions, results }]);
  expect(text).toContain("| a.mcworld | 1 | 2 | 1 | 0 | 0 | 1 | 1 | 2 |");
  expect(text).toContain("| a.mcworld | 2、4 | 経路なし | 1.5 64 0.5 | 6.5 64 0.5 | 5.0 | 0.0 | 4 64 0 | 足場\\|1 |");
  expect(routeMarkdown([{ file: "a.mcworld", actions: [{ do: "jump", ticks: 1 }], results: [result(0)] }])).toEqual([]);
});
