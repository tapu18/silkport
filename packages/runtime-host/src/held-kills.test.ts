import { expect, it, vi } from "vitest";
import type { Entity } from "@minecraft/server";

const killed = vi.hoisted(() => [] as string[]);
vi.mock("@minecraft/server", () => ({world: {getEntity: (id: string) => ({kill: () => { killed.push(id); }})}}));
const { endKills, findsEntities, holdKill, isHeldKill, isReleasedKill, releaseKills } = await import("./held-kills.ts");

it("removes a killed stand-in when the tick ends, or before Bedrock looks for entities (#1816)", () => {
  expect(holdKill({id: "pig", typeId: "minecraft:pig"} as Entity)).toBe(false);
  for (const type of ["marker", "interaction", "text_display"]) expect(holdKill({id: type, typeId: `je2be:${type}`} as Entity)).toBe(true);
  expect(["pig", "marker", "interaction", "text_display"].map(isHeldKill)).toEqual([false, true, true, true]);
  expect(killed).toEqual([]);
  releaseKills();
  expect(killed).toEqual(["marker", "interaction", "text_display"]);
  expect([isHeldKill("marker"), isReleasedKill("marker")]).toEqual([false, true]);
  endKills();
  expect(isReleasedKill("marker")).toBe(false);
  expect(killed).toHaveLength(3);
});

it("knows the commands that can find a killed stand-in", () => {
  for (const command of ["effect @e[tag=a] speed", "execute as @n run say a", "function a:b", "execute at @s run function a:b"]) expect(findsEntities(command), command).toBe(true);
  for (const command of ["setblock 0 0 0 stone", "tp @s ~ ~1 ~", "particle a:b ~ ~ ~", "tellraw @a {}"]) expect(findsEntities(command), command).toBe(false);
});
