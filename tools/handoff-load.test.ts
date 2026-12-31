import { expect, it } from "vitest";
import { disturbances, loadMarkdown, loadNote } from "./handoff-load.ts";

const cpu = (cores: number) => ({ wallMs: 10_000, cpuMs: cores * 10_000 });
const memory = (availableMb: number, oomKills = 0) => ({ availableMb, swapFreeMb: 0, oomKills });
const quiet = { otherCpu: cpu(0.3), memory: memory(2000) };

it("marks other work in the window or during the operations, and little memory (#1931)", () => {
  expect(disturbances(quiet)).toEqual([]);
  expect(disturbances({ ...quiet, otherCpu: cpu(1.2) })).toEqual(["重なり"]);
  expect(disturbances({ ...quiet, actionsCpu: cpu(1.9) })).toEqual(["重なり"]);
  expect(disturbances({ otherCpu: cpu(2), memory: memory(100) })).toEqual(["重なり", "メモリ不足"]);
  expect(disturbances({ ...quiet, memory: memory(2000, 1) })).toEqual(["メモリ不足"]);
  expect(disturbances({})).toEqual([]);
});

it("lists every run, and warns under the list only when one is marked", () => {
  const worlds = [{ file: "demo.mcworld", bedrock: quiet, bedrockPlayer: {}, bedrockActions: { ...quiet, actionsCpu: cpu(1.9), memory: memory(300) } }];
  const text = loadMarkdown(worlds);
  expect(text).toContain("| demo.mcworld | なし | 0.30 | — | 2000 / 0 | なし |");
  expect(text).toContain("| demo.mcworld | あり | — | — | — | — |");
  expect(text).toContain("| demo.mcworld | 操作 | 0.30 | 1.90 | 300 / 0 | **重なり**・**メモリ不足** |");
  expect(loadNote(worlds).join("\n")).toContain("回：demo.mcworld（操作、重なり・メモリ不足）。");
  expect(loadNote([{ ...worlds[0]!, bedrockActions: quiet }])).toEqual([]);
});
