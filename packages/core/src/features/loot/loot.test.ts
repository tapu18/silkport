import { expect, it } from "vitest";
import type { CommandIR } from "../../command/parser.ts";
import { deserializeStorage } from "../../command/ir-codec.ts";
import { parseSnbt } from "../../command/snbt.ts";
import type { MappingLookup } from "../../mappings/mappings.ts";
import { RuntimeState } from "../../runtime/command.ts";
import { defaultExecutionContext } from "../../runtime/context.ts";
import { loadDatapacks } from "../../runtime/datapacks.ts";
import { lootCommandRejection } from "./command.ts";
import { rollLoot } from "./evaluate.ts";
import { readLootTable } from "./read-table.ts";
import { scatterStacks } from "./scatter.ts";
import { earlyLootProblems, lootConditions, lootTexts, type LootFunction, type LootTable } from "./table.ts";

const context = defaultExecutionContext();
const item = (name: string, rest: object = {}) => ({type: "item", name, ...rest});
const one = (entry: object, rest: object = {}) => ({pools: [{rolls: 1, entries: [entry], ...rest}]});

/** Compile tables as the converter does, send them through JSON, and roll `a:main`. */
function roll(tables: Record<string, unknown>, version = "26.3", random = () => 0) {
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, random});
  const lootTables = Object.fromEntries(Object.entries(tables).map(([id, raw]) => [id, readLootTable(raw, undefined, version).table!]));
  loadDatapacks(state, JSON.parse(JSON.stringify({schemaVersion: 1, packs: [{functions: {}, tags: {}, lootTables}]})));
  return rollLoot(state, "a:main", context);
}
const ids = (result: ReturnType<typeof roll>) => typeof result === "string" ? result : result.map(stack => stack && `${stack.id.slice(10)}*${stack.amount}`);
/** The functions read for one item, as the pack holds them. */
function functions(list: object[], version: string): LootFunction[] {
  const {table, problems} = readLootTable(one(item("stick", {functions: list})), undefined, version);
  expect(problems).toEqual([]);
  return table!.pools[0]!.entries[0]!.functions ?? [];
}

it("settles fractional numbers as each version does: 26.3 truncates, earlier ones round (#894)", () => {
  const table = (field: string, type: string) => ({pools: [{rolls: 1.6, entries: [item("stone", {[field]: [{[type]: "set_count", count: 2.5}]})]}]});
  expect(ids(roll({"a:main": table("modifier", "type")}))).toEqual(["stone*2"]);
  for (const version of ["1.20.4", "1.21.4", "26.2"]) expect(ids(roll({"a:main": table("functions", "function")}, version))).toEqual(["stone*3", "stone*3"]);
});

it("ignores the field names of other versions, as Java does (#894)", () => {
  const both = one(item("stone", {functions: [{function: "set_count", count: 5}], modifier: {type: "set_count", count: 7}}));
  expect(ids(roll({"a:main": both}))).toEqual(["stone*7"]);
  expect(ids(roll({"a:main": both}, "1.21.4"))).toEqual(["stone*5"]);
  expect(readLootTable(one(item("stone", {functions: {function: "set_count", count: 5}})), undefined, "1.21.4")).toMatchObject({problems: ["定義を読めない: expected array"]});
});

it("gives JSON numbers of custom_data the smallest type and keeps the types of SNBT (#894)", () => {
  const expected = parseSnbt("{a:1b,b:300s,c:70000,d:5000000000L,e:1.5f,f:0.1d,g:1b}");
  const [json] = functions([{function: "set_custom_data", tag: {a: 1, b: 300, c: 70000, d: 5e9, e: 1.5, f: 0.1, g: true}}], "1.21.4");
  const [snbt] = functions([{function: "set_custom_data", tag: "{a:1,b:2d}"}], "1.21.4");
  expect(json?.kind === "data" && deserializeStorage(json.tag)).toEqual(expected);
  expect(snbt?.kind === "data" && deserializeStorage(snbt.tag)).toEqual(parseSnbt("{a:1,b:2d}"));
});

it("reads the texts of set_name, set_lore and set_nbt as Java before 1.20.3 does (#1667)", () => {
  const stack = (version: string, ...list: object[]) => roll({"a:main": one(item("stick", {functions: list}))}, version);
  // Recorded from Java 1.20.2 in packages/bridge/src/lenient-text-1-20/java.json.
  expect(stack("1.20.2", {function: "set_name", name: {text: "a", color: "nocolor", bold: "true"}}, {function: "set_lore", lore: [5, {text: "b", bold: 1}]}))
    .toMatchObject([{name: "§la", lore: ["5", "b"]}]);
  expect(stack("1.20.2", {function: "set_nbt", tag: `{display:{Name:'{"text":7,"italic":"TRUE"}'}}`})).toMatchObject([{name: "§o7"}]);
  // Java does not load the file.
  const broken = one(item("stick", {functions: [{function: "set_name", name: {text: "a", color: null}}]}));
  expect(readLootTable(broken, undefined, "1.20.2")).toMatchObject({problems: ["定義を読めない: invalid text component"]});
});

it("reads the effects that set_nbt gave a potion before 1.20.2 (#1668, #1790)", () => {
  const given = (version: string) => roll({"a:main": one(item("potion", {functions: [{function: "set_nbt", tag: "{CustomPotionEffects:[{Id:1}]}"}]}))}, version);
  expect(JSON.stringify(given("1.20.1"), (_key, value: unknown) => value instanceof Map ? [...value] : value)).toContain("minecraft:speed");
  // Later versions keep it as the map's own data.
  expect(given("1.20.2")).toMatchObject([{customData: parseSnbt("{CustomPotionEffects:[{Id:1}]}")}]);
});

it("resolves the texts of set_name and set_lore for the executor, and reports the ones it cannot read (#1846)", () => {
  const code = {nbt: "code", storage: "a:s"}, named = (name: unknown, entity = "this") => one(item("paper", {modifier: {type: "set_name", entity, name}}));
  const state = new RuntimeState({entities: () => [{id: "p", name: "P", type: "minecraft:player", tags: [], position: [0, 0, 0], rotation: [0, 0], dimension: "minecraft:overworld", eyeHeight: 1.6}], readBlock: () => undefined});
  const given = (raw: unknown, executor?: string) => {
    state.lootTables.set("a:main", JSON.parse(JSON.stringify(readLootTable(raw).table)) as LootTable);
    const stacks = rollLoot(state, "a:main", {...context, ...(executor && {executor})});
    return typeof stacks === "string" ? stacks : stacks[0]!.name;
  };
  // Each item has the value of its time.
  for (const value of ["1", "2"]) {
    state.storage.writable("a:s").value.set("code", parseSnbt(value));
    expect(given(named([code, " ", {selector: "@s"}]), "p")).toBe(`§6${value}§r P`);
  }
  expect(given(named(code))).toBeUndefined();

  const problems = (name: unknown, entity?: string) => readLootTable(named(name, entity)).problems;
  expect(problems(code, "attacker")).toEqual([expect.stringContaining("entity が this でないため")]);
  expect(problems({nbt: "Brain", entity: "@s"})).toEqual([expect.stringContaining("set_name の nbt・score・selector 成分を読めない")]);
  expect(problems([code, {keybind: "key.jump"}])).toEqual([expect.stringContaining("custom_name")]);
  // The converter names the state such a text reads, and what a container filled without a player lacks.
  const tables = new Map([["a:main", readLootTable(named(code)).table!]]);
  expect(lootTexts("a:main", tables)).toHaveLength(1);
  expect(earlyLootProblems("a:main", {tables, predicates: new Map(), problems: new Map()})).toEqual([expect.stringContaining("開けたプレイヤーがまだいない")]);
});

it("gives a player head the name and the UUID of the player who runs the command (#2135)", () => {
  const entity = (id: string, type: string) => ({id, type, tags: [], position: [0, 0, 0] as [number, number, number], rotation: [0, 0] as [number, number], dimension: "minecraft:overworld", eyeHeight: 1.6});
  const given = (id: string, executor?: string, uuid = true) => {
    const state = new RuntimeState({entities: () => [{...entity("p", "minecraft:player"), name: "P"}, entity("s", "minecraft:armor_stand")], readBlock: () => undefined, ...(uuid && {entityUuid: () => [1, 2, 3, 4] as const})});
    // In the functions of the pool, where the item is not known at conversion.
    state.lootTables.set("a:main", readLootTable(one(item(id), {modifier: {type: "fill_player_head", entity: "this"}})).table!);
    const stacks = rollLoot(state, "a:main", {...context, ...(executor && {executor})});
    return typeof stacks === "string" ? stacks : stacks[0]!.compared;
  };
  expect(given("player_head", "p")).toEqual(parseSnbt('{"minecraft:profile":{name:"P",id:[I;1,2,3,4]}}'));
  for (const [id, executor] of [["player_head", "s"], ["player_head", undefined], ["stick", "p"]] as const) expect(given(id, executor)).toBeUndefined();
  expect(given("player_head", "p", false)).toContain("UUID");

  const read = (id: string, entity?: unknown) => readLootTable(one(item(id, {modifier: {type: "fill_player_head", entity}})));
  expect(read("player_head", "this")).toMatchObject({problems: [], warnings: [expect.stringContaining("スキン")]});
  // Java changes nothing either.
  for (const nothing of [read("player_head", "attacker"), read("stick", "this")]) expect(nothing).toMatchObject({problems: [], warnings: []});
  expect(read("player_head").table).toBeUndefined();
  const tables = new Map([["a:main", read("player_head", "this").table!]]);
  expect(earlyLootProblems("a:main", {tables, predicates: new Map(), problems: new Map()})).toEqual([expect.stringContaining("fill_player_head")]);
});

it("turns set_nbt of 1.20.4 into components, and reports the other keys (#894, #1012)", () => {
  const read = readLootTable(one(item("potion", {functions: [{function: "set_nbt", tag: "{mine:1b,CustomPotionColor:3,Fireworks:{}}"}]})), undefined, "1.20.4");
  expect(read.problems).toEqual(["旧アイテム NBT の Fireworks は未対応"]);
  const legacy = (name: string, ...tags: string[]) => roll({"a:main": one(item(name, {functions: tags.map(tag => ({function: "set_nbt", tag}))}))}, "1.20.4");
  expect(legacy("iron_sword", "{mine:1b,CustomModelData:3,Unbreakable:1b,Damage:2,Enchantments:[{id:'sharpness',lvl:2s}],display:{Name:'\"N\"',Lore:['\"L\"']}}")).toMatchObject([{
    customData: parseSnbt("{mine:1b}"), unbreakable: true, damage: 2, enchantments: [["minecraft:sharpness", 2]], name: "N", lore: ["L"],
  }]);
  // The pages and the title come from separate functions, and Java reads raw line breaks in the JSON.
  expect(legacy("written_book", "{pages:['[\"\",{\"text\":\"a\nb\"}]']}", "{title:'T',author:'A',resolved:1b}")).toMatchObject([{book: {title: "T", author: "A", pages: ["a\nb"]}}]);
  expect(legacy("ender_eye", "{Enchantments:[{}]}")).toMatchObject([{compared: parseSnbt("{'minecraft:enchantment_glint_override':1b}")}]);
  expect(readLootTable(one(item("stick", {functions: [{function: "set_nbt", tag: "{mine:1b}"}]})), undefined, "1.21.4").problems)
    .toEqual(["アイテム修飾子 minecraft:set_nbt は未対応で、適用しない"]);
});

it("edits the pages of a book, filling in formats and dividing long pages (#1012)", () => {
  const pages = (mode: string, list: unknown[], rest = {}) => ({type: "set_written_book_pages", mode, pages: list, ...rest});
  const book = (...modifier: object[]) => roll({"a:main": one(item("written_book", {modifier}))});
  const cover = {type: "set_components", components: {written_book_content: {title: "T", author: "A"}}};
  expect(book(cover, pages("append", [{translate: "%s\n\n%s", with: ["a", {text: "b", color: "red"}]}, "x"]), pages("insert", [{raw: "y"}], {offset: 1})))
    .toMatchObject([{book: {title: "T", author: "A", pages: ["a\n\n§cb§r", "y", "x"]}}]);
  expect(book(pages("replace_all", ["あ".repeat(100)]))).toMatchObject([{book: {title: "", author: "", pages: ["あ".repeat(85), "あ".repeat(15)]}}]);
  // Text in a style of Java alone is kept, with a note.
  expect(readLootTable(one(item("written_book", {modifier: pages("append", [{text: "a", color: "#123456", click_event: {action: "open_url", url: "https://example.com"}}])}))))
    .toMatchObject({problems: [], warnings: [expect.stringContaining("16進の色"), expect.stringContaining("ページのクリック操作")]});
});

it("sets and adds enchantments within what Bedrock accepts (#1012)", () => {
  const set = (enchantments: object, add = false) => ({type: "set_enchantments", enchantments, add});
  const levels = (name: string, ...modifier: object[]) => {
    const result = roll({"a:main": one(item(name, {modifier}))});
    return typeof result === "string" ? result : [result[0]!.id, result[0]!.enchantments];
  };
  expect(levels("iron_sword", set({sharpness: 1, knockback: 1}), set({sharpness: 2}, true), set({knockback: 0}))).toEqual(["minecraft:iron_sword", [["minecraft:sharpness", 3]]]);
  expect(levels("book", set({wind_burst: 1}))).toEqual(["minecraft:enchanted_book", [["minecraft:wind_burst", 1]]]);
  const armor = one(item("iron_chestplate", {modifier: set({fire_protection: 4, protection: 4, binding_curse: 1})}));
  expect(roll({"a:main": armor})).toMatchObject([{enchantments: [["minecraft:protection", 4], ["minecraft:binding", 1]]}]);
  expect(readLootTable(armor)).toMatchObject({problems: [], warnings: [expect.stringContaining("fire_protection は protection と同時に付かない")]});
});

it("sets the part of the durability that is left, and edits model data lists (#1012)", () => {
  const wear = (modifier: object[], random?: () => number) => {
    const result = roll({"a:main": one(item("iron_sword", {modifier}))}, "26.3", random);
    return typeof result === "string" ? result : result[0]!.durabilityEdits;
  };
  const left = (damage: unknown, add = false) => ({type: "set_damage", damage, add});
  expect(wear([left(0.25)])).toEqual([{left: 0.25}]);
  expect(wear([left(0.25), left(0.5, true)])).toEqual([{left: 0.25}, {left: 0.5, add: true}]);
  expect(wear([left(5)])).toEqual([{left: 5}]);
  expect(wear([left({type: "uniform", min: 0.5, max: 1})], () => 0.5)).toEqual([{left: 0.75}]);
  expect(wear([{type: "set_components", components: {damage: 3}}, left(0.5, true)])).toEqual([{left: 0.5, add: true}]);
  const strings = (mode: string, values: string[]) => ({type: "set_custom_model_data", strings: {mode, values}});
  expect(roll({"a:main": one(item("stick", {modifier: [strings("append", ["p"]), strings("append", ["q"])]}))}))
    .toMatchObject([{compared: parseSnbt("{'minecraft:custom_model_data':{strings:['p','q']}}")}]);
  expect(functions([{function: "set_custom_model_data", value: 3}], "1.21.1")).toMatchObject([{kind: "set", components: expect.stringContaining("floats")}]);
});

it("leaves out functions that need a tool, an explosion or an attacker (#1012)", () => {
  expect(functions([{type: "explosion_decay"}, {type: "apply_bonus", enchantment: "fortune", formula: "ore_drops"}].map(({type, ...rest}) => ({function: type, ...rest})), "1.21.4")).toEqual([]);
});

it("applies functions from the entry to the pool to the table, and edits lore by mode (#894)", () => {
  const count = (n: number, add = false) => ({type: "set_count", count: n, add});
  expect(ids(roll({"a:main": {modifier: count(1, true), pools: [{rolls: 1, modifier: count(10, true), entries: [item("stone", {modifier: count(2)})]}]}}))).toEqual(["stone*13"]);
  const lore = (mode: string, lines: string[], rest = {}) => ({type: "set_lore", mode, lore: lines, ...rest});
  const result = roll({"a:main": one(item("stone", {modifier: [lore("replace_all", ["a", "b", "c"]), lore("append", ["d"]), lore("insert", ["x"], {offset: 1}), lore("replace_section", ["y"], {offset: 2, size: 2})]}))});
  expect(JSON.stringify(result)).toMatch(/a.*x.*y.*d/);
  expect(JSON.stringify(result)).not.toMatch(/"b"|"c"/);
});

it("chooses by weight, stops alternatives at the first success and keeps empty stacks (#894)", () => {
  const pool = (...entries: object[]) => ({"a:main": {pools: [{rolls: 1, entries}]}});
  const weighted = pool(item("stone", {weight: 1}), item("dirt", {weight: 0}), item("sand", {weight: 3}));
  expect(ids(roll(weighted, "26.3", () => 0.2))).toEqual(["stone*1"]);
  expect(ids(roll(weighted, "26.3", () => 0.25))).toEqual(["sand*1"]);
  const never = {condition: {type: "random_chance", chance: 0}};
  expect(ids(roll(pool({type: "alternatives", children: [item("stone", never), item("dirt"), item("sand")]})))).toEqual(["dirt*1"]);
  expect(ids(roll(pool({type: "sequence", children: [item("stone"), item("dirt", never), item("sand")]}), "26.3", () => 0.99))).toEqual(["stone*1"]);
  // A group of one child fails with it up to 26.3 (#994).
  const group = pool({type: "alternatives", children: [{type: "group", children: [item("stone", never)]}, item("dirt")]});
  expect(["26.3", "26.4", "26.4.1"].map(version => ids(roll(group, version)))).toEqual([["dirt*1"], [], []]);
  expect(ids(roll(pool(item("stone", {modifier: {type: "set_count", count: 0}}))))).toEqual([undefined]);
  expect(ids(roll(pool({type: "empty"})))).toEqual([]);
});

it("skips unsupported functions but fails on unsupported entries, conditions and missing tables (#894)", () => {
  const enchant = one(item("stone", {modifier: [{type: "exploration_map"}, {type: "set_count", count: 4}]}));
  expect(readLootTable(enchant).problems).toEqual(["アイテム修飾子 minecraft:exploration_map は未対応で、適用しない"]);
  expect(ids(roll({"a:main": enchant}))).toEqual(["stone*4"]);
  const rain = {type: "weather_check", raining: true};
  // The item arrives without the change that depends on the unknown condition.
  expect(ids(roll({"a:main": one(item("stone", {modifier: {type: "set_count", count: 4, condition: rain}}))}))).toEqual(["stone*1"]);
  expect(roll({"a:main": one(item("stone", {condition: rain}))})).toContain("weather_check");
  expect(roll({"a:main": one({type: "dynamic", name: "a:b"})})).toContain("minecraft:dynamic");
  expect(roll({"a:main": one({type: "loot_table", value: "a:none"})})).toBe("ルートテーブル a:none がデータパックにない");
  expect(roll({"a:main": one({type: "loot_table", value: "a:main"})})).toContain("入れ子が深すぎる");
  expect(roll({"a:main": {pools: [{rolls: 20_000, entries: [item("stone")]}]}})).toContain("10000 回を超えた");
});

it("fixes the conditions that this loot source decides (#894)", () => {
  const when = (type: string) => ids(roll({"a:main": one(item("stone", {condition: {type}}))}));
  expect([when("survives_explosion"), when("killed_by_player"), when("match_tool")]).toEqual([["stone*1"], [], []]);
});

it("reports an item without one Bedrock item, and the tables and conditions a table reaches (#894)", () => {
  const mappings = {scriptItem: (id: string) => id === "minecraft:stone" ? id : undefined} as unknown as MappingLookup;
  const read = readLootTable({pools: [{rolls: 1, entries: [item("dragon_egg"), {type: "loot_table", value: "b:c"}]}]}, mappings);
  expect(read).toMatchObject({problems: ["Script API で一意に扱える BE のアイテム ID がない: minecraft:dragon_egg"], references: ["b:c"]});
  const inner = readLootTable(one(item("stone", {condition: {type: "random_chance", chance: 1}}))).table!;
  expect(lootConditions("a:main", new Map([["a:main", read.table!], ["b:c", inner]]))).toHaveLength(1);
});

it("accepts loot lines only with a data pack table as the source (#894)", () => {
  const literal = (name: string) => ({kind: "literal" as const, name, start: 0, end: 0});
  const table = {...literal("loot_table"), kind: "argument" as const, value: {kind: "resource" as const, id: "a:main", tag: false}};
  const line = (source: string, value: object = table) => ({source: "", context: [], command: {name: "loot",
    nodes: [literal("insert"), {...literal("pos"), kind: "argument"}, literal(source), value]}}) as unknown as CommandIR;
  expect(lootCommandRejection(line("loot"))).toBeUndefined();
  expect(lootCommandRejection(line("loot"), new Set(["a:main"]))).toBeUndefined();
  expect(lootCommandRejection(line("loot"), new Set())).toBe("ルートテーブル a:main がデータパックにない");
  expect(lootCommandRejection(line("mine"))).toBe("loot の入力 mine は未対応");
});

it("splits and scatters the stacks of a container table and loses what does not fit (#1032)", () => {
  let seed = 1;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  let split = false;
  for (let i = 0; i < 200; i++) {
    const parts = scatterStacks([40, 0, 1, 7], 27, random);
    const total = (from: number) => parts.filter(part => part.from === from).reduce((sum, part) => sum + part.amount, 0);
    expect([0, 1, 2, 3].map(total)).toEqual([40, 0, 1, 7]);
    expect(new Set(parts.map(part => part.slot)).size).toBe(parts.length);
    expect(parts.every(part => part.amount > 0 && part.slot >= 0 && part.slot < 27)).toBe(true);
    split ||= parts.length > 3;
  }
  expect(split).toBe(true);
  expect(scatterStacks(Array(30).fill(1), 5, random).map(part => part.slot).sort()).toEqual([0, 1, 2, 3, 4]);
  expect(scatterStacks(Array(27).fill(64), 27, random).every(part => part.amount === 64)).toBe(true);
  expect(scatterStacks([], 27, random)).toEqual([]);
});

it("reads the item and block names of the source version (#1680)", () => {
  const mappings = {scriptItem: (id: string) => ["minecraft:short_grass", "minecraft:stick"].includes(id) ? id : undefined,
    placementRows: (id: string) => id === "minecraft:short_grass" ? [{java: {id, states: {}}, bedrock: {id, states: {}}}] : []} as unknown as MappingLookup;
  const read = (version: string, id = "minecraft:grass") => readLootTable(one(item(id)), mappings, version);
  for (const id of ["grass", "minecraft:grass", "short_grass"]) {
    expect(read("1.20.2", id)).toMatchObject({problems: [], table: {pools: [{entries: [{kind: "item", id: "minecraft:short_grass"}]}]}});
  }
  // Java 1.20.3 does not load this table.
  expect(read("1.20.3").problems).toEqual(["Script API で一意に扱える BE のアイテム ID がない: minecraft:grass"]);

  const placeable = (version: string) => readLootTable(one(item("stick", {functions: [{function: "set_nbt", tag: "{CanPlaceOn:['minecraft:grass'],mine:'minecraft:grass'}"}]})), mappings, version);
  expect(placeable("1.20.2").problems).toEqual([]);
  const read1 = placeable("1.20.2").table!.pools[0]!.entries[0]!.functions!;
  expect(read1).toMatchObject([{kind: "data"}, {kind: "set", blocks: {"minecraft:can_place_on": ["minecraft:short_grass"]}}]);
  // The map's own data keeps what it wrote.
  expect(read1[0]!.kind === "data" && deserializeStorage(read1[0]!.tag)).toEqual(parseSnbt("{mine:'minecraft:grass'}"));
  expect(JSON.stringify(placeable("1.20.3").table)).not.toContain("short_grass");
});

it("reads the scute and the chain of older versions (#1461)", () => {
  const known = ["minecraft:turtle_scute", "minecraft:iron_chain", "minecraft:stick"];
  const mappings = {scriptItem: (id: string) => known.includes(id) ? id : undefined,
    placementRows: (id: string) => id === "minecraft:iron_chain" ? [{java: {id, states: {}}, bedrock: {id, states: {}}}] : []} as unknown as MappingLookup;
  for (const [old, current, last, next] of [["scute", "turtle_scute", "1.20.4", "1.20.5"], ["chain", "iron_chain", "1.21.8", "1.21.9"]] as const) {
    expect(readLootTable(one(item(old)), mappings, last)).toMatchObject({problems: [], table: {pools: [{entries: [{kind: "item", id: `minecraft:${current}`}]}]}});
    expect(readLootTable(one(item(old)), mappings, next).problems).toEqual([`Script API で一意に扱える BE のアイテム ID がない: minecraft:${old}`]);
  }
  const tagged = readLootTable(one(item("stick", {functions: [{function: "set_nbt", tag: "{CanDestroy:['minecraft:chain']}"}]})), mappings, "1.20.4");
  const components = readLootTable(one(item("stick", {functions: [{function: "set_components", components: {can_break: {blocks: "chain"}}}]})), mappings, "1.21.8");
  for (const {problems, table} of [tagged, components]) {
    expect(problems).toEqual([]);
    expect(table!.pools[0]!.entries[0]!.functions).toMatchObject([{kind: "set", blocks: {"minecraft:can_break": ["minecraft:iron_chain"]}}]);
  }
});

it("says which random enchantments Bedrock lacks, and leaves out those of data packs (#1040)", () => {
  const read = (id: string, fn: object, version = "1.21.4") => {
    const {problems, warnings, table} = readLootTable(one(item(id, {functions: [fn]})), undefined, version);
    return {problems, warnings, functions: table!.pools[0]!.entries[0]!.functions};
  };
  expect(read("iron_sword", {function: "enchant_randomly", options: ["looting", "sweeping_edge"]})).toEqual({problems: [],
    warnings: ["アイテムの効果: minecraft:enchant_randomly（sweeping_edge は BE にない） は BE で再現しない"], functions: [{kind: "enchantRandomly", options: ["looting", "sweeping_edge"]}]});
  // Java does not give it to a bow either.
  expect(read("bow", {function: "enchant_with_levels", levels: 5, options: ["power", "sweeping_edge"]}).warnings).toEqual([]);
  expect(read("stick", {function: "enchant_randomly", options: "sharpness", only_compatible: false})).toMatchObject({problems: [],
    warnings: [expect.stringContaining("sharpness は このアイテムに付かない")], functions: [{any: true}]});
  expect(read("bow", {function: "enchant_randomly", options: ["demo:fast", "power"]})).toMatchObject({warnings: [], functions: [{options: ["power"]}],
    problems: ["エンチャントの候補 demo:fast はデータパックの定義で、候補から除く"]});
  expect(read("bow", {function: "enchant_randomly", options: "#demo:fast"})).toMatchObject({functions: [{options: []}], problems: [expect.stringContaining("#demo:fast")]});
  // The old name, and no question of whether it fits.
  expect(read("bow", {function: "enchant_randomly", enchantments: ["sweeping"]}, "1.20.4").functions).toEqual([{kind: "enchantRandomly", options: ["sweeping_edge"], any: true}]);
  expect(JSON.stringify(read("iron_spear", {function: "enchant_randomly"}, "1.21.4"))).not.toContain("lunge");
  expect(JSON.stringify(read("iron_spear", {function: "enchant_randomly"}, "1.21.11"))).toContain("lunge");
});

it("adds random enchantments to those of the item, and makes a new book (#1040)", () => {
  const given = (id: string, ...list: object[]) => roll({"a:main": one(item(id, {functions: list}))}, "1.21.4");
  const before = (level: number) => ({function: "set_enchantments", enchantments: {sharpness: level}}), sharpness = {function: "enchant_randomly", options: "sharpness"};
  // The draw is level 1. Java keeps the higher level.
  expect(given("iron_sword", before(3), sharpness)).toMatchObject([{enchantments: [["minecraft:sharpness", 3]]}]);
  expect(given("iron_sword", before(3), {function: "enchant_randomly", options: "looting"})).toMatchObject([{enchantments: [["minecraft:sharpness", 3], ["minecraft:looting", 1]]}]);
  const named = [{function: "set_count", count: 3}, {function: "set_name", name: "Notes"}];
  expect(given("book", ...named, sharpness)).toEqual([{id: "minecraft:enchanted_book", amount: 1, enchantments: [["minecraft:sharpness", 1]]}]);
  // Nothing fits: Java leaves the books of `enchant_randomly`, but `enchant_with_levels` still makes an enchanted one.
  expect(given("book", ...named, {function: "enchant_randomly", options: []})).toMatchObject([{id: "minecraft:book", amount: 3, name: "Notes"}]);
  expect(ids(given("book", ...named, {function: "enchant_with_levels", levels: 0, options: "mending"}))).toEqual(["enchanted_book*1"]);
});
