import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { isNoFloor } from "./no-floor.ts";

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));

// #1941: the Bedrock blocks on which the runtime's spreadplayers stands nobody, against Java's own answer for every block.
it("stands entities on the Bedrock blocks whose Java blocks are floors", () => {
  const measured = read("poc/spreadplayers/results.blocks.java.json") as Record<string, string[]>;
  const refused = new Set(measured["layer refused, ceiling refused"]), air = new Set(measured["layer -60, ceiling -60"]);
  const {blocks} = read("servers/mappings/mappings.json") as {blocks: {java: {id: string}; bedrock: {id: string}}[]};
  const wrong = new Set<string>();
  for (const {java, bedrock} of blocks) {
    const id = java.id.replace("minecraft:", "");
    if (!air.has(id) && isNoFloor(bedrock.id) !== refused.has(id)) wrong.add(`${id} → ${bedrock.id}`);
  }
  expect(refused.size).toBeGreaterThan(200);
  expect([...wrong]).toEqual([]);
});
