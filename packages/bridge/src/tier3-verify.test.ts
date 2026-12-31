// 検証用のシナリオへの本文の差し込みと、座標の置き換え（#978）。サーバーでの検証は tier3-verify.servers.test.ts。
import { expect, it } from "vitest";
import type { Tier3Original, Tier3Rewrite } from "@je2be/converter";
import { buildVerification, mapPositions, type VerificationScenario } from "./tier3-verify.ts";

const block = (x: number, kind: "impulse" | "chain", command: string) => ({
  dimension: "minecraft:overworld", pos: [x, 64, -500] as [number, number, number], kind, facing: "east" as const, conditional: kind === "chain", auto: kind === "chain", command, trackOutput: true,
});
const original: Tier3Original = {
  target: { kind: "composite", targets: [
    { kind: "chain", dimension: "minecraft:overworld", head: [1000, 64, -500] }, { kind: "function", pack: "p", functions: ["t:a", "t:new"] },
    { kind: "definition", pack: "p", paths: ["data/t/recipe/key.json"] },
  ] },
  functions: { "t:a": ["setblock 1002 70 -500 stone"], "t:b": ["say b"] },
  definitions: { "data/t/recipe/key.json": '{"type":"r"}', "data/t/predicate/deep/p.json": '{"condition":"c"}' },
  chains: [{ dimension: "minecraft:overworld", head: [1000, 64, -500], blocks: [block(1000, "impulse", "team add x"), block(1001, "chain", "function t:a")] }],
  omittedFunctions: [],
};
const rewrite: Tier3Rewrite = {
  functions: { "t:a": ["function t:new"], "t:new": ["setblock 1002 70 -500 dirt"] }, chains: [{ dimension: "minecraft:overworld", head: [1000, 64, -500], commands: ["say x", "function t:a"] }],
  removed: ["data/t/recipe/key.json"], implementations: [], sha256: "", generated: {},
};
const input: VerificationScenario = {
  description: "d", setup: [], play: [{ ticks: 1 }], observe: { scores: ["t"] }, requiredObservations: ["scores.t.a"],
  datapack: { functions: { "t:probe": ["say probe"] } },
  world: { chains: [{ head: [1000, 64, -500], at: [2, -57, 2] }], positions: [{ from: [1002, 70, -500], to: [8, -57, 8] }] },
};
const java = { version: "1.20.4", enabledPacks: ["bundle"] };

it("replaces whole coordinate triples only, without chaining", () => {
  const map = mapPositions([{ from: [1, 2, -3], to: [4, 5, 6] }, { from: [4, 5, 6], to: [7, 8, 9] }]);
  expect(map("fill 1 2 -3 4 5 6 stone")).toBe("fill 4 5 6 7 8 9 stone");
  expect(map("@e[x=1,y=2,z=-3,dx=1] { x: 1, y: 2, z: -3 }")).toBe("@e[x=4,y=5,z=6,dx=1] { x: 4, y: 5, z: 6 }");
  for (const text of ["tp 11 2 -3", "tp 1 2 -30", "tp 1 2 -3.5", "tp ~1 2 -3", "tp -1 2 -3", "tp 1 2 3"]) expect(map(text)).toBe(text);
  expect(() => mapPositions([{ from: [1, 2, 3], to: [0, 0, 0] }, { from: [1, 2, 3], to: [1, 1, 1] }])).toThrow("重なります");
});

it("inserts the world's bodies, version and packs, and swaps only the rewritten ones", () => {
  const verification = buildVerification("s", input, java, original);
  const blocks = (commands: string[]) => [{ commandBlocks: [
    { pos: [2, -57, 2], kind: "impulse", facing: "east", conditional: false, alwaysActive: false, command: commands[0] },
    { pos: [3, -57, 2], kind: "chain", facing: "east", conditional: true, alwaysActive: true, command: commands[1] },
  ] }];
  expect(verification.scenario).toMatchObject({ java, actions: blocks(["team add x", "function t:a"]) });
  expect(verification.scenario).not.toHaveProperty("world");
  expect(verification.scenario.datapack).toEqual({
    functions: { "t:probe": ["say probe"], "t:a": ["setblock 8 -57 8 stone"], "t:b": ["say b"] },
    recipes: { "t:key": { type: "r" } }, predicates: { "t:deep/p": { condition: "c" } },
  });
  const { scenario, rewriteWorld } = verification.rewritten(rewrite);
  expect(rewriteWorld).toBeUndefined();
  expect(scenario.actions).toEqual(blocks(["say x", "function t:a"]));
  expect(scenario.datapack).toEqual({
    functions: { "t:probe": ["say probe"], "t:a": ["function t:new"], "t:b": ["say b"], "t:new": ["setblock 8 -57 8 dirt"] },
    predicates: { "t:deep/p": { condition: "c" } },
  });
});

it("rejects scenarios that copy a body by hand or accept a difference", () => {
  for (const id of ["t:a", "t:new"]) {
    expect(() => buildVerification("s", { ...input, datapack: { functions: { [id]: [] } } }, java, original)).toThrow(id);
  }
  expect(() => buildVerification("s", { ...input, knownDiffs: { "scores.t.a": "x" } }, java, original)).toThrow("knownDiffs");
  expect(() => buildVerification("s", { ...input, requiredObservations: [] }, java, original)).toThrow("requiredObservations");
});
