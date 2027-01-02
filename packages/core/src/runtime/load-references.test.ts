import { expect, it } from "vitest";
import { compileMacroTemplate } from "../command/macro-template.ts";
import { CommandParser, toCommandIR, type CommandTreeNode } from "../command/parser.ts";
import { nbt } from "../nbt/nbt.ts";
import { commandNeeds, needsKey, readLootNeeds, type LootNeeds } from "../features/loot/needs.ts";
import { executeCommand } from "./command.ts";
import { RuntimeState } from "./command.ts";
import { loadReferences, macroReferenceCheck, referenceChecks } from "./load-references.ts";

// The forms that `loot` and `recipe` have in commands.json. What Java does with them is recorded in packages/bridge/src/unloaded-functions/java.json.
const argument = (parser: string, rest: object = {}) => ({ type: "argument" as const, parser, ...rest });
const score = { type: "literal", children: { players: { type: "literal", children: { add: { type: "literal", children: { targets: argument("minecraft:score_holder", { children: { objective: argument("minecraft:objective", { children: { score: argument("brigadier:integer", { executable: true }) } }) } }) } } } } } };
const tree = { type: "root", children: {
  scoreboard: score,
  function: { type: "literal", children: { name: argument("minecraft:function", { executable: true, children: { arguments: argument("minecraft:nbt_compound_tag", { executable: true }) } }) } },
  recipe: { type: "literal", children: { give: { type: "literal", children: { targets: argument("minecraft:entity", { properties: { type: "players", amount: "multiple" }, children: { recipe: argument("minecraft:resource_key", { properties: { registry: "minecraft:recipe" }, executable: true }) } }) } } } },
  loot: { type: "literal", children: { spawn: { type: "literal", children: { targetPos: argument("minecraft:vec3", { children: { loot: { type: "literal", children: { loot_table: argument("minecraft:loot_table", { executable: true }) } }, fish: { type: "literal", children: { loot_table: argument("minecraft:loot_table", { executable: true }) } } } }) } } } },
  effect: { type: "literal", children: { give: { type: "literal", children: { targets: argument("minecraft:entity", { properties: { type: "entities", amount: "multiple" }, children: { effect: argument("minecraft:resource_or_tag", { properties: { registry: "minecraft:mob_effect" }, executable: true }) } }) } } } },
  advancement: { type: "literal", children: { grant: { type: "literal", children: { targets: argument("minecraft:entity", { properties: { type: "players", amount: "multiple" }, children: { only: { type: "literal", children: { advancement: argument("minecraft:resource_key", { properties: { registry: "minecraft:advancement" }, executable: true }) } } } }) } } } },
  return: { type: "literal", children: { run: { type: "literal" } } },
  execute: { type: "literal", children: { run: { type: "literal" }, if: { type: "literal", children: { predicate: { type: "literal", children: { predicate: argument("minecraft:loot_predicate", { executable: true, redirect: ["execute"] }) } } } } } },
} } as unknown as CommandTreeNode;
const parser = new CommandParser(tree, { textFormat: "snbt" });
const line = (source: string) => { const parsed = parser.parse(source); if (!parsed.ok) throw Error(parsed.error.message); return toCommandIR(source, parsed.nodes); };
const template = (source: string) => { const result = compileMacroTemplate(parser, source, "26.4.1"); if (!result.ok) throw Error(result.reason); return result.ir; };

it("looks more and more names up from Java 1.20.5 on", () => {
  const named = { inline: false, all: false }, all = { inline: true, all: true };
  expect(["1.20.4", "1.20.5", "26.2", "26.3", "26.4", "26.4.1"].map(referenceChecks)).toEqual([undefined, named, named, { inline: true, all: false }, all, all]);
});

it("finds what the parts of a line name", () => {
  const all = { inline: true, all: true }, named = { inline: false, all: false };
  expect(loadReferences(line("recipe give @a a:b"), all)).toEqual([{ kind: "recipe", id: "a:b" }]);
  expect(loadReferences(line("loot spawn 1 2 3 loot b"), named)).toEqual([{ kind: "loot_table", id: "minecraft:b" }]);
  expect(loadReferences(line("loot spawn 1 2 3 fish b"), all)).toEqual([{ kind: "loot_table", id: "minecraft:b" }]);
  expect(loadReferences(template("$recipe give @a a:$(x)"), all)).toMatchObject([{ kind: "recipe", filled: true }]);
  expect(loadReferences(template("$loot spawn $(x) 2 3 loot a:b"), all)).toEqual([{ kind: "loot_table", id: "a:b", limited: true }]);
  expect(loadReferences(line("effect give @a #a:b"), all)).toEqual([{ kind: "tags/mob_effect", id: "a:b" }]);
  expect(loadReferences(line("effect give @a a:b"), all)).toEqual([]);
  expect(loadReferences(line("execute if predicate a:p run return run advancement grant @a only a:b"), all)).toEqual([{ kind: "predicate", id: "a:p" }, { kind: "advancement", id: "a:b" }]);
  // Before Java 26.4, only loot tables, item modifiers and predicates count.
  for (const source of ["recipe give @a a:b", "effect give @a #a:b", "advancement grant @a only a:b", "scoreboard players add a t 1"]) expect(loadReferences(line(source), named)).toEqual([]);
});

it("reads definitions in the line from Java 26.3 on", () => {
  const inverted = line('execute if predicate {type:"inverted",term:"a:p"} run return run advancement grant @a only a:b');
  expect(loadReferences(inverted, { inline: true, all: false })).toEqual([{ kind: "predicate", inline: { needs: [], names: [{ kind: "predicate", id: "a:p" }] } }]);
  expect(loadReferences(inverted, { inline: false, all: false })).toEqual([]);
  const table = line('loot spawn 1 2 3 loot {pools:[{rolls:1,entries:[{type:"item",name:"stone",modifier:["a:m",{type:"apply_bonus"}],condition:"a:p"}]}]}');
  expect(loadReferences(table, { inline: true, all: true })).toEqual([{ kind: "loot_table", limited: true,
    inline: { needs: ["道具"], names: [{ kind: "item_modifier", id: "a:m" }, { kind: "predicate", id: "a:p" }] } }]);
});

it("fails the whole call when a macro line comes to name something unknown", () => {
  const state = new RuntimeState();
  state.scores.addObjective("t");
  state.functions.set("a:give", [line("scoreboard players add #ran t 1"), template("$recipe give @a a:$(x)")]);
  state.functions.set("a:loot", [line("scoreboard players add #ran t 1"), template("$loot spawn $(x) 2 3 loot a:bad")]);
  const call = (source: string) => executeCommand(state, line(source));
  state.macros.refuses = macroReferenceCheck({ recipes: ["a:known"], functions: { "a:loot": "a:bad is missing" } });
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
  expect(["a:item", "a:loop", "a:free", "a:gone"].map(id => commandNeeds(files.get(needsKey("loot_table", id)), files))).toEqual([["道具", "攻撃者"], ["道具", "攻撃者"], [], []]);
});
