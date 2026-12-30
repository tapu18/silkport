import { expect, it } from "vitest";
import type { Block } from "../../runtime/context.ts";
import { isPistonBlock, pistonCandidates } from "./piston.ts";

const base = (id: string): Block[] => ["false", "true"].map(extended => ({ kind: "block", id: `minecraft:${id}`, states: { extended, facing: "up" }, tag: false }));

it("reads the state of a moving piston base as Java shows it", () => {
  const both = base("sticky_piston"), [retracted, extended] = both;
  expect(pistonCandidates(both, "Expanding")).toEqual([extended]);
  expect(pistonCandidates(both, "Expanded")).toEqual([extended]);
  expect(pistonCandidates(both, "Retracted")).toEqual([retracted]);
  // Without the component the condition stays ambiguous.
  expect(pistonCandidates(both, undefined)).toBe(both);
});

it("knows the blocks that Java shows as a moving piston at times", () => {
  expect(["piston", "sticky_piston", "piston_head", "moving_piston"].map(id => isPistonBlock(`minecraft:${id}`))).toEqual([true, true, true, true]);
  expect(["minecraft:stone", "minecraft:sticky_piston_head", "other:piston"].some(isPistonBlock)).toBe(false);
});
