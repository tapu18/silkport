import { expect, it } from "vitest";
import type { ActionInput, ActionResult, PlayerAction } from "../packages/bridge/src/probe-contract.ts";
import { inputMarkdown, summarizeInputs } from "./handoff-inputs.ts";

it("光線を通らなかった press とクリックを数える (#1837)", () => {
  const press: PlayerAction = { do: "press", at: [1, 2, 3], ticks: 1 }, right: PlayerAction = { do: "right_click", at: [1, 2, 3], ticks: 1 };
  const steps: [PlayerAction, ActionInput?][] = [
    [press, { ray: true }], [press, { ray: false, blocked: "je2be:interaction" }], [press, { ray: false }], [press],
    [{ do: "jump", ticks: 1 }], [right, { injected: true }], [right, { blocked: "minecraft:glass", injected: true }], [right, { injected: false }],
    [{ do: "left_click", at: [1, 2, 3], ticks: 1 }, { blocked: "minecraft:glass" }], [press, { ray: true }],
  ];
  const actions = steps.map(([action]) => action);
  // The last one was never reached.
  const results = steps.slice(0, -1).map(([, input], index): ActionResult =>
    ({ index, done: true, stopped: false, runTick: { ticks: 1, max: 1, over50: 0 }, started: 0, failedLines: {}, ...(input && { input }) }));
  expect(summarizeInputs(actions, results)).toEqual({ presses: 3, clicks: 4, missed: 2, blocked: 2, injected: 2,
    missedBy: { "je2be:interaction": 1 }, blockedBy: { "minecraft:glass": 2 } });
  expect(inputMarkdown([{ file: "a.mcworld", actions, results }])).toContain("| a.mcworld | 3 | 2（je2be:interaction 1） | 4 | 2（glass 2） | 2 |");
  expect(inputMarkdown([{ file: "a.mcworld", actions: [{ do: "jump", ticks: 1 }], results: [] }])).toEqual([]);
});
