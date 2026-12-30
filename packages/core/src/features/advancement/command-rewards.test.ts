import { expect, it } from "vitest";
import type { CommandIR } from "../../command/parser.ts";
import { defaultExecutionContext, executeCommand, functionCall, RuntimeState } from "../../runtime/command.ts";
import type { RewardCall, RuntimeEntity } from "../../runtime/context.ts";
import { achieveAdvancements } from "./command.ts";
import { readAdvancementDefinition } from "./state.ts";

const player: RuntimeEntity = {id: "p", name: "Alice", type: "minecraft:player", tags: [], position: [1, 80, 2], rotation: [90, 0], dimension: "minecraft:overworld", eyeHeight: 1.62};
const native = (name: string): CommandIR => ({source: name, context: [], command: {name, nodes: []}});

/** The names of the native commands that ran, where `give` achieves `test:items` and its reward takes that back. */
function run(lines: string[], reward: string[], revoke = true): {trace: string[]; contexts: RewardCall["context"][]; result: unknown} {
  const trace: string[] = [], contexts: RewardCall["context"][] = [];
  let pending: RewardCall[] = [];
  const state: RuntimeState = new RuntimeState({
    entities: () => [player], readBlock: () => undefined,
    runNative: (command, context) => {
      trace.push(command.name);
      if (command.name === "reward") contexts.push(context);
      if (command.name === "give") pending.push(...achieveAdvancements(state, {trigger: "inventory_changed", player, inventory: []}));
      if (command.name === "reward" && revoke) state.advancements.change("Alice", "test:items", false);
      return {success: true, result: 7};
    },
    takeRewards: () => { const taken = pending; pending = []; return taken; },
  });
  state.advancements.setDefinitions(new Map([["test:items", readAdvancementDefinition({criteria: {a: {trigger: "inventory_changed"}}, rewards: {function: "test:reward"}})!]]));
  state.functions.set("test:reward", reward.map(native));
  state.functions.set("test:main", lines.map(native));
  return {trace, contexts, result: executeCommand(state, functionCall("test:main"))};
}

it("runs the reward of a command before the next line, as the player", () => {
  const {trace, contexts} = run(["give", "after"], ["reward"]);
  expect(trace).toEqual(["give", "reward", "after"]);
  expect(contexts).toEqual([expect.objectContaining({executor: "p", position: [1, 80, 2], rotation: [90, 0]})]);
});

it("runs each reward once, and again after the reward took the advancement back", () => {
  expect(run(["give", "give", "after"], ["reward"]).trace).toEqual(["give", "reward", "give", "reward", "after"]);
  expect(run(["give", "give", "after"], ["reward"], false).trace).toEqual(["give", "reward", "give", "after"]);
});

it("keeps the outcome of the command that achieved the advancement", () => {
  let taken = 0;
  const state: RuntimeState = new RuntimeState({entities: () => [], readBlock: () => undefined, runNative: () => ({success: true, result: 7}),
    takeRewards: () => taken++ ? [] : [{id: "test:none", context: defaultExecutionContext()}]});
  state.functions.set("test:none", []);
  expect(executeCommand(state, native("give"))).toEqual({success: true, result: 7});
  // Asked after the command and after the reward function.
  expect(taken).toBe(2);
});

it("unlocks the recipes for the player who completes the advancement, before any reward function (#1097)", () => {
  const trace: string[] = [];
  const state: RuntimeState = new RuntimeState({entities: () => [player, {...player, id: "q", name: "Bob"}], readBlock: () => undefined,
    runNative: (_command, {executor}) => { trace.push(`function ${executor}`); return {success: true, result: 1}; },
    unlockRecipes: (id, recipes) => { trace.push(`${id} ${recipes.join(" ")}`); }});
  state.advancements.setDefinitions(new Map([["test:a", readAdvancementDefinition({criteria: {a: {trigger: "impossible"}, b: {trigger: "impossible"}},
    rewards: {recipes: ["test:x", "minecraft:stick", "test:y"], function: "test:reward"}})!]]));
  state.functions.set("test:reward", [native("reward")]);
  const change = (operation: "grant" | "revoke", target: {kind: "name"; value: string} | {kind: "selector"; selector: {variable: "a"; arguments: []}}, criterion?: string) => executeCommand(state, {source: "", context: [], command: {name: "advancement", nodes: [
    {kind: "literal", name: operation, start: 0, end: 0}, {kind: "argument", name: "targets", start: 0, end: 0, value: target},
    {kind: "literal", name: "only", start: 0, end: 0}, {kind: "argument", name: "advancement", start: 0, end: 0, value: {kind: "resource", id: "test:a", tag: false}},
    ...(criterion ? [{kind: "argument" as const, name: "criterion", start: 0, end: 0, value: {kind: "string" as const, value: criterion}}] : []),
  ]}});
  const alice = {kind: "name", value: "Alice"} as const;
  change("grant", alice, "a");
  expect(trace).toEqual([]);
  change("grant", alice, "b");
  expect(trace.splice(0)).toEqual(["p test:x test:y", "function p"]);
  change("grant", alice);
  change("revoke", alice);
  expect(trace).toEqual([]);
  change("grant", {kind: "selector", selector: {variable: "a", arguments: []}});
  expect(trace).toEqual(["p test:x test:y", "q test:x test:y", "function p", "function q"]);
});
