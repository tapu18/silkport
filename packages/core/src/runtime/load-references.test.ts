import { expect, it } from "vitest";
import { compileMacroTemplate } from "../command/macro-template.ts";
import { CommandParser, toCommandIR, type CommandTreeNode } from "../command/parser.ts";
import { nbt } from "../nbt/nbt.ts";
import { lootCommandNeeds, needsKey, readLootNeeds, type LootNeeds } from "../features/loot/needs.ts";
import { executeCommand } from "./command.ts";
import { RuntimeState } from "./command.ts";
import { checksReferences, loadReference, macroReferenceCheck } from "./load-references.ts";

// The forms that `loot` and `recipe` have in commands.json. What Java does with them is recorded in packages/bridge/src/unloaded-functions/java.json.
const argument = (parser: string, rest: object = {}) => ({ type: "argument" as const, parser, ...rest });
const score = { type: "literal", children: { players: { type: "literal", children: { add: { type: "literal", children: { targets: argument("minecraft:score_holder", { children: { objective: argument("minecraft:objective", { children: { score: argument("brigadier:integer", { executable: true }) } }) } }) } } } } } };
const tree = { type: "root", children: {
  scoreboard: score,
  function: { type: "literal", children: { name: argument("minecraft:function", { executable: true, children: { arguments: argument("minecraft:nbt_compound_tag", { executable: true }) } }) } },
  recipe: { type: "literal", children: { give: { type: "literal", children: { targets: argument("minecraft:entity", { properties: { type: "players", amount: "multiple" }, children: { recipe: argument("minecraft:resource_key", { properties: { registry: "minecraft:recipe" }, executable: true }) } }) } } } },
  loot: { type: "literal", children: { spawn: { type: "literal", children: { targetPos: argument("minecraft:vec3", { children: { loot: { type: "literal", children: { loot_table: argument("minecraft:loot_table", { executable: true }) } } } }) } } } },
} } as unknown as CommandTreeNode;
const parser = new CommandParser(tree, { textFormat: "snbt" });
const line = (source: string) => { const parsed = parser.parse(source); if (!parsed.ok) throw Error(parsed.error.message); return toCommandIR(source, parsed.nodes); };
const template = (source: string) => { const result = compileMacroTemplate(parser, source, "26.4.1"); if (!result.ok) throw Error(result.reason); return result.ir; };

it("looks names up from Java 26.4 on", () => {
  expect(["1.20.4", "1.21.11", "26.3", "26.4", "26.4.1"].map(checksReferences)).toEqual([false, false, false, true, true]);
});

it("finds what the last command of a line names", () => {
  expect(loadReference(line("recipe give @a a:b"))).toEqual({ kind: "recipe", id: "a:b" });
  expect(loadReference(line("loot spawn 1 2 3 loot b"))).toEqual({ kind: "loot", id: "minecraft:b" });
  expect(loadReference(template("$recipe give @a a:$(x)"))).toMatchObject({ kind: "recipe", filled: true });
  expect(loadReference(template("$loot spawn $(x) 2 3 loot a:b"))).toEqual({ kind: "loot", id: "a:b" });
  expect(loadReference(line("scoreboard players add a t 1"))).toBeUndefined();
});

it("fails the whole call when a macro line comes to name something unknown", () => {
  const state = new RuntimeState();
  state.scores.addObjective("t");
  state.functions.set("a:give", [line("scoreboard players add #ran t 1"), template("$recipe give @a a:$(x)")]);
  state.functions.set("a:loot", [line("scoreboard players add #ran t 1"), template("$loot spawn $(x) 2 3 loot a:bad")]);
  const call = (source: string) => executeCommand(state, line(source));
  state.macros.refuses = macroReferenceCheck({ recipes: ["a:known"], lootTables: ["a:bad"] });
  expect(call('function a:give {x:"gone"}')).toMatchObject({ success: false, error: expect.stringContaining("unknown recipe a:gone (line 2)") });
  expect(call("function a:loot {x:1}")).toMatchObject({ success: false, error: expect.stringContaining("a:bad") });
  expect(state.scores.get("#ran", "t")).toBeUndefined();
  call('function a:give {x:"known"}');
  expect(state.scores.get("#ran", "t")).toBe(1);
  // Without the list, every recipe may exist.
  state.macros.refuses = macroReferenceCheck({});
  call('function a:give {x:"other"}');
  expect(state.scores.get("#ran", "t")).toBe(2);
});

it("collects what a table needs through the files it names, and leaves conditions and item data aside", () => {
  const files: LootNeeds = new Map();
  const bonus = { type: "apply_bonus", enchantment: "fortune", formula: "ore_drops" };
  const table = (id: string, entry: object) => files.set(needsKey("loot_table", id), readLootNeeds({ pools: [{ rolls: 1, entries: [entry] }] }, "loot_table"));
  files.set(needsKey("item_modifier", "a:list"), readLootNeeds([bonus, "a:score"], "item_modifier"));
  files.set(needsKey("item_modifier", "a:score"), readLootNeeds({ type: "set_count", count: { type: "score", target: { type: "context", target: "attacker" }, score: "s" } }, "item_modifier"));
  table("a:item", { type: "item", name: "stone", modifier: "a:list" });
  table("a:loop", { type: "loot_table", value: ["a:loop", "a:item"] });
  table("a:free", { type: "item", name: "stone", condition: { type: "match_tool", predicate: {} },
    modifier: [{ type: "set_components", components: { "minecraft:custom_data": { type: "apply_bonus" } } }, { type: "set_name", entity: "this", name: "x" }] });
  expect(["a:item", "a:loop", "a:free", "a:gone"].map(id => lootCommandNeeds(id, files))).toEqual([["道具", "攻撃者"], ["道具", "攻撃者"], [], []]);
});
