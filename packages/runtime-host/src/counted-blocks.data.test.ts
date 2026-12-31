import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { countsIn } from "./counted-blocks.ts";

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));
const names = ["world_surface", "motion_blocking", "motion_blocking_no_leaves", "ocean_floor"] as const;

// #2051: the heightmaps that count each Bedrock block, against Java's own answer for every state.
it("counts the Bedrock blocks whose Java states are counted", () => {
  const counted = new Map<string, string>();
  for (const [heightmaps, blocks] of Object.entries(read("poc/heightmaps/results.java.json") as Record<string, string[]>)) for (const block of blocks) counted.set(block, heightmaps);
  const {blocks} = read("servers/mappings/mappings.json") as {blocks: {java: {id: string; states: Record<string, string>}; bedrock: {id: string}}[]};
  const wrong = new Set<string>();
  for (const {java, bedrock} of blocks) {
    const id = java.id.replace("minecraft:", ""), waterlogged = java.states.waterlogged ?? "false";
    const expected = counted.get(id) ?? counted.get(`${id}[waterlogged=${waterlogged}]`);
    if (expected === "none") continue;
    const actual = names.filter(name => countsIn(name, {typeId: bedrock.id, isWaterlogged: waterlogged === "true"})).join("+");
    if (actual !== expected) wrong.add(`${id}[waterlogged=${waterlogged}] → ${bedrock.id}: ${actual} instead of ${expected}`);
  }
  expect(counted.size).toBeGreaterThan(1300);
  expect([...wrong]).toEqual([]);
});
