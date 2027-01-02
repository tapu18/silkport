import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

// Replays what BDS reports for each way to craft (docs/findings/04-Script-API/1633-recipe-crafted.md), also those of the
// 2x2 grid and the cursor that no simulated player can do, and compares minecraft.crafted with Java's record (#2181).
const fake = vi.hoisted(() => {
  const listeners = new Map<string, (event: unknown) => void>();
  return {listeners, afterEvents: new Proxy({}, {get: (_, name) => ({subscribe: (listener: (event: unknown) => void) => { listeners.set(String(name), listener); }})})};
});
vi.mock("@minecraft/server", () => ({world: {afterEvents: fake.afterEvents}, system: {}, EquipmentSlot: {}}));
vi.mock("./item-nbt.ts", () => ({predicateComponents: () => undefined}));
vi.mock("./dropped-item.ts", () => ({}));
vi.mock("./item-command.ts", () => ({}));
import type { Player } from "@minecraft/server";
import { RuntimeState, type CraftedItems } from "@je2be/core/host";
import { craftedCriteria, craftResult, craftTrials, undetectedCrafts } from "../../bridge/src/scenario/runtime-host/recipe-crafted.ts";
import { carriedChange, craftsOf, endCraftingTick, registerCrafting } from "./crafting.ts";
import { craftable, craftedCount, setRecipeResults } from "./recipe-results.ts";

const java = JSON.parse(readFileSync(new URL("./recipe-crafted.java.json", import.meta.url), "utf8")) as Record<string, Record<string, number>>;
const mc = (id: string) => `minecraft:${id}`;
const planks = ["oak_planks", "birch_planks"].map(mc), recipe = (id: string, cells: string[][], result: string, count: number): CraftedItems["recipes"][number] => [id, {cells, result: {id: mc(result), count}}];
const counted: CraftedItems = {
  items: ["stick", "crafting_table", "golden_shovel", "emerald"].map(item => [mc(item), item]),
  recipes: [recipe("minecraft:stick", [planks, planks], "stick", 4), recipe("minecraft:stick_from_bamboo_item", [[mc("bamboo")], [mc("bamboo")]], "stick", 1),
    recipe("minecraft:crafting_table", [planks, planks, planks, planks], "crafting_table", 1),
    recipe("probe:shaped", [[mc("amethyst_shard")], [mc("flint")]], "golden_shovel", 1), recipe("probe:shapeless", [[mc("flint")], [mc("brick")], [mc("brick")]], "emerald", 2)],
};
const stack = (id: string, amount: number) => amount ? {typeId: mc(id), amount, maxAmount: 64} : undefined;

it.each(Object.entries(craftTrials).filter(([, {instead}]) => !instead || instead === "give" || instead === "pickup"))("adds what Java adds for %s", (name, {items, screen, lay, take, instead}) => {
  fake.listeners.clear();
  let cursor: ReturnType<typeof stack>;
  const player = {id: name, typeId: "minecraft:player", isValid: true, getComponent: () => ({get item() { return cursor; }})} as unknown as Player;
  const fire = (event: string, value: object) => fake.listeners.get(event)!(value);
  const scores: Record<string, number> = {}, state = new RuntimeState();
  setRecipeResults([], new Map(), counted);
  registerCrafting(() => craftable(state).size > 0);
  const tick = () => {
    for (const craft of craftsOf(player, craftable(state))) {
      const [item, count] = craftedCount(state, craft)!;
      scores[`made_${item}`] = (scores[`made_${item}`] ?? 0) + count;
    }
    endCraftingTick();
  };
  const slot = (id: string, before: number, after: number) => carriedChange({player, slot: 0, beforeItemStack: stack(id, before), itemStack: stack(id, after)} as unknown as Parameters<typeof carriedChange>[0]);
  const held = items.map(([, count]) => count), [, made, each] = craftResult(name);

  if (screen === "table") fire("blockContainerOpened", {block: {typeId: "minecraft:crafting_table"}, openSource: {entity: player}});
  else fire("entityContainerOpened", {entity: player});
  for (const [at, , count] of lay) { slot(items[at]![0], held[at]!, held[at]! -= count); tick(); }
  const dropped = (id: string, count: number) => [{isValid: true, getComponent: () => ({itemStack: stack(id, count)})}];
  if (take === "shift") slot(made, 0, each * lay[0]![2]);
  else if (take === "throw") fire("entityItemDrop", {entity: player, items: dropped(made, each)});
  else if (take) {
    for (let i = 1; i <= take; i++) { cursor = stack(made, each * i); tick(); }
    cursor = undefined;
    slot(made, 0, each * take);
  } else if (instead === "pickup") {
    fire("entityItemPickup", {entity: player, items: [stack("stick", 4)]});
    slot("stick", 0, 4);
  } else if (!instead) for (const [at, , count] of lay) slot(items[at]![0], held[at]!, held[at]! += count);
  tick();
  if (screen === "table") fire("blockContainerClosed", {closeSource: {entity: player}});
  else fire("entityContainerClosed", {entity: player});
  tick();
  expect(scores).toEqual(Object.fromEntries(Object.entries(java[name]!).filter(([objective]) => objective in craftedCriteria && !undetectedCrafts.includes(objective))));
});

it("watches nothing in a world that counts no crafts, and ignores the recipes of other items", () => {
  const state = new RuntimeState();
  setRecipeResults([], new Map());
  expect(craftable(state).size).toBe(0);
  setRecipeResults([], new Map(), {...counted, items: [["minecraft:stick", "stick"]]});
  const count = (recipe: string) => craftedCount(state, {recipe, ingredients: []});
  expect([count("minecraft:stick"), count("probe:shaped"), count("a:none")]).toEqual([["stick", 4], undefined, undefined]);
});
