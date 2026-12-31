import { expect, it } from "vitest";
import { nbtToPlain } from "../java/world.ts";
import type { ArgumentValue } from "./arguments.ts";
import { deserializeCommandIR, serializeCommandIR } from "./ir-codec.ts";
import { normalizeCommandIR } from "./normalize-command.ts";
import { normalize1_20_3Names, upgrade1_20_3Data } from "./normalize-1-20-3.ts";
import { CommandParser, toCommandIR, type CommandIR, type CommandTreeNode } from "./parser.ts";
import { parseSnbt } from "./snbt.ts";
import type { NbtCompound } from "../nbt/nbt.ts";

const literal = (children: Record<string, CommandTreeNode>): CommandTreeNode => ({ type: "literal", children });
const arg = (parser: string, children?: Record<string, CommandTreeNode>): CommandTreeNode => ({ type: "argument", parser, executable: true, ...(children && { children }) });
const value = literal({ value: literal({ value: arg("minecraft:nbt_tag") }) });
const targets = (rest: Record<string, CommandTreeNode>) => ({
  entity: literal({ target: arg("minecraft:entity", rest) }), block: literal({ targetPos: arg("minecraft:block_pos", rest) }), storage: literal({ target: arg("minecraft:resource_location", rest) }),
});
const again = { redirect: ["execute"] };
const tree: CommandTreeNode = { type: "root", children: {
  setblock: literal({ pos: arg("minecraft:block_pos", { block: arg("minecraft:block_state") }) }),
  give: literal({ targets: arg("minecraft:entity", { item: arg("minecraft:item_stack") }) }),
  clear: literal({ targets: arg("minecraft:entity", { item: arg("minecraft:item_predicate") }) }),
  summon: literal({ entity: arg("minecraft:resource_location", { pos: arg("minecraft:vec3", { nbt: arg("minecraft:nbt_compound_tag") }) }) }),
  particle: literal({ name: arg("minecraft:particle") }),
  tellraw: literal({ targets: arg("minecraft:entity", { message: arg("minecraft:component") }) }),
  data: literal({ merge: literal(targets({ nbt: arg("minecraft:nbt_compound_tag") })), modify: literal(targets({ targetPath: arg("minecraft:nbt_path", { set: value, append: value }) })) }),
  execute: literal({
    if: literal({
      block: literal({ pos: arg("minecraft:block_pos", { block: { ...arg("minecraft:block_predicate"), ...again } }) }),
      entity: literal({ entities: { ...arg("minecraft:entity"), ...again } }),
      data: literal(targets({ path: { ...arg("minecraft:nbt_path"), ...again } })),
    }),
    run: { type: "literal" },
  }),
} };

const parse = (source: string, version = "1.20.2"): CommandIR => {
  const result = new CommandParser(tree, { version, textFormat: "json" }).parse(source);
  if (!result.ok) throw new Error(`${source}: ${JSON.stringify(result.error)}`);
  return toCommandIR(source, result.nodes);
};
const values = (ir: CommandIR): (ArgumentValue | undefined)[] => [...ir.context.flatMap(step => step.nodes), ...ir.command?.nodes ?? []].map(node => node.value);
const upgraded = (source: string) => {
  const result = normalize1_20_3Names(parse(source));
  if (!result.ok) throw new Error(result.reason);
  return values(result.ir);
};

it.each([
  // Arguments, and the NBT that commands write.
  ["setblock 0 0 0 minecraft:grass", "setblock 0 0 0 minecraft:short_grass"],
  ["setblock 0 0 0 grass", "setblock 0 0 0 short_grass"],
  ["execute if block 0 0 0 minecraft:grass", "execute if block 0 0 0 minecraft:short_grass"],
  ["give @a grass", "give @a short_grass"],
  ["clear @a minecraft:grass", "clear @a minecraft:short_grass"],
  ["particle block grass", "particle block short_grass"],
  ["particle item minecraft:grass", "particle item minecraft:short_grass"],
  ['give @a stone{CanPlaceOn:["minecraft:grass","grass","#minecraft:grass"],mine:"minecraft:grass"}', 'give @a stone{CanPlaceOn:["minecraft:short_grass","minecraft:short_grass","#minecraft:grass"],mine:"minecraft:grass"}'],
  ['setblock 0 0 0 chest{Items:[{id:"grass",Count:1b}]}', 'setblock 0 0 0 chest{Items:[{id:"minecraft:short_grass",Count:1b}]}'],
  ['give @a chest{BlockEntityTag:{Items:[{id:"minecraft:grass"}]}}', 'give @a chest{BlockEntityTag:{Items:[{id:"minecraft:short_grass"}]}}'],
  ['summon falling_block 0 0 0 {BlockState:{Name:"grass"},Passengers:[{id:"item",Item:{id:"minecraft:grass"}}]}', 'summon falling_block 0 0 0 {BlockState:{Name:"minecraft:short_grass"},Passengers:[{id:"item",Item:{id:"minecraft:short_grass"}}]}'],
  ['data modify entity @s HandItems[0].id set value "minecraft:grass"', 'data modify entity @s HandItems[0].id set value "minecraft:short_grass"'],
  ['data modify block 0 0 0 Items append value {id:"minecraft:grass"}', 'data modify block 0 0 0 Items append value {id:"minecraft:short_grass"}'],
  ['data merge entity @s {block_state:{Name:"minecraft:grass"}}', 'data merge entity @s {block_state:{Name:"minecraft:short_grass"}}'],
  // Conditions. Java writes the namespace, so one without it matches nothing.
  ['execute if entity @e[nbt={Item:{id:"minecraft:grass"}}]', 'execute if entity @e[nbt={Item:{id:"minecraft:short_grass"}}]'],
  ['execute if data entity @s Inventory[{id:"minecraft:grass"}]', 'execute if data entity @s Inventory[{id:"minecraft:short_grass"}]'],
  ['execute if data entity @s {SelectedItem:{id:"minecraft:grass"}}', 'execute if data entity @s {SelectedItem:{id:"minecraft:short_grass"}}'],
  ['execute if block 0 0 0 chest{Items:[{id:"minecraft:grass"}]}', 'execute if block 0 0 0 chest{Items:[{id:"minecraft:short_grass"}]}'],
])("reads %s as the current names (#1667)", (old, current) => {
  expect(upgraded(old)).toEqual(values(parse(current)));
});

it.each([
  'data modify storage a:b x set value {id:"minecraft:grass",Item:{id:"minecraft:grass"}}',
  'data modify entity @s data.Item set value {id:"minecraft:grass"}',
  'summon marker 0 0 0 {data:{Item:{id:"minecraft:grass"}},Tags:["grass"]}',
  'execute if data storage a:b {Item:{id:"minecraft:grass"}}',
  'execute if entity @e[nbt={Item:{id:"grass"}}]',
  'give @a stone{id:"minecraft:grass",mine:{Items:[{id:"minecraft:grass"}]}}',
  "setblock 0 0 0 minecraft:grass_block",
  "execute if block 0 0 0 #minecraft:grass",
  // Texts that later releases read alike keep the author's spelling.
  `summon marker 0 0 0 {CustomName:'{ "text" : "a" }'}`,
])("leaves %s as it is", source => {
  expect(upgraded(source)).toEqual(values(parse(source)));
});

it("starts at the releases that know the old name", () => {
  const id = (version: string) => {
    const result = normalizeCommandIR(parse("setblock 0 0 0 minecraft:grass", version), version);
    return result.ok && values(result.ir).flatMap(value => value?.kind === "block" ? value.id : []);
  };
  expect(["1.20", "1.20.2", "1.20.3", "1.20.4"].map(id)).toEqual([["minecraft:short_grass"], ["minecraft:short_grass"], ["minecraft:grass"], ["minecraft:grass"]]);
});

it("rewrites the lenient texts of names, signs and items", () => {
  const plain = (data: string) => nbtToPlain(upgrade1_20_3Data(parseSnbt(data) as NbtCompound));
  expect(plain(`{CustomName:'{"text":"a","color":"nocolor"}',front_text:{messages:['{"text":5}','"b"']},Item:{id:"stone",tag:{display:{Name:'{"text":"a","bold":"true"}',Lore:['1.50']},mine:'{"text":5}'}}}`)).toEqual({
    CustomName: '{"text":"a"}', front_text: { messages: ['{"text":"5"}', '"b"'] },
    Item: { id: "stone", tag: { display: { Name: '{"text":"a","bold":true}', Lore: ['{"text":"1.50"}'] }, mine: '{"text":5}' } },
  });
});

it("reads the texts of commands by their release", () => {
  const text = (source: string, version: string) => values(parse(source, version)).find(value => value?.kind === "text");
  const line = 'tellraw @a {"text":"a","color":"nocolor","bold":"true","italic":1}';
  expect(text(line, "1.20.2")).toEqual(text('tellraw @a {"text":"a","bold":true,"italic":false}', "1.20.4"));
  // Java 1.20.4 rejects it (#430).
  expect(() => text(line, "1.20.4")).toThrow("色 'nocolor' がない");
  // Java 1.20.2 does not load a function with this line.
  expect(new CommandParser(tree, { version: "1.20.2", textFormat: "json" }).parse('tellraw @a {"text":null}').ok).toBe(false);
});

it("gives the components of an item tag the current names and texts (#1643)", () => {
  const upgradedFrom = (source: string, version: string) => {
    const result = normalizeCommandIR(parse(source, version), version);
    if (!result.ok) throw new Error(result.reason);
    return values(result.ir);
  };
  const item = (block: string, name: string) => `{CanDestroy:["${block}"],display:{Name:'${name}'}}`;
  const old = item("grass", '{"text":"a","color":"nocolor","bold":"true"}'), current = item("minecraft:short_grass", '{"text":"a","bold":true}');
  for (const line of [(tag: string) => `give @a stone${tag}`, (tag: string) => `data modify entity @s Item set value {id:"minecraft:stone",Count:1b,tag:${tag}}`]) {
    const converted = upgradedFrom(line(old), "1.20.2");
    expect(converted).toEqual(upgradedFrom(line(current), "1.20.4"));
    expect(JSON.stringify(converted, (_, value) => value instanceof Map ? [...value] : value)).toContain("minecraft:can_break");
  }
});

const call = (name: string): CommandIR => ({ source: `${name} t:f`, context: [], command: { name, nodes: [
  { kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: 12, value: { kind: "resource", id: "t:f", tag: false } },
] } });
const normalized = (ir: CommandIR, version: string) => {
  const result = normalizeCommandIR(ir, version);
  if (!result.ok) throw new Error(result.reason);
  return result.ir;
};

it("marks only function calls written before 1.20.3, and keeps the mark in the pack (#1666)", () => {
  const ir = normalized(call("function"), "1.20.2");
  expect(ir.command?.legacyResult).toBe(true);
  const document = { grammarVersion: "1.20.2", textFormat: "json" as const, ir };
  expect(deserializeCommandIR(serializeCommandIR(document))).toEqual({ ok: true, document });
  expect(normalized(call("function"), "1.20.3").command).not.toHaveProperty("legacyResult");
  expect(normalized(call("say"), "1.20.2").command).not.toHaveProperty("legacyResult");
});

/** What `line` becomes, and what the same line with the current name becomes. */
const renames = (line: string, old: string, current: string, version: string) => {
  const from = (source: string) => values(normalized(parse(source, version), version));
  return { result: from(line), expected: from(line.replaceAll(`"${old}"`, `"minecraft:${current}"`).replaceAll(`minecraft:${old}`, `minecraft:${current}`)) };
};
const text = (value: unknown) => JSON.stringify(value, (_, part) => part instanceof Map ? [...part] : part);

// The forms of Java 1.20.4, which has both old names.
it.each([
  "give @a minecraft:ID",
  "clear @a minecraft:ID",
  "particle item minecraft:ID",
  'setblock 0 0 0 chest{Items:[{Slot:0b,id:"minecraft:ID",Count:1b}]}',
  'setblock 0 0 0 chest{Items:[{Slot:0b,id:"ID",Count:1b}]}',
  'execute if block 0 0 0 chest{Items:[{id:"minecraft:ID"}]}',
  'summon item 0 0 0 {Item:{id:"minecraft:ID",Count:1b}}',
  'summon zombie 0 0 0 {HandItems:[{id:"minecraft:ID",Count:1b},{}],Passengers:[{id:"item",Item:{id:"ID",Count:1b}}]}',
  'data modify block 0 0 0 Items append value {Slot:1b,id:"minecraft:ID",Count:1b}',
  'data modify entity @s Item.id set value "minecraft:ID"',
  'execute if entity @e[nbt={Item:{id:"minecraft:ID"}}]',
  'execute if entity @a[nbt={Inventory:[{id:"minecraft:ID"}]}]',
  'execute if data entity @s Inventory[{id:"minecraft:ID"}]',
  'execute if data entity @s HandItems[{id:"minecraft:ID"}]',
])("reads the scute and the chain of 1.20.4 in %s (#1461)", line => {
  for (const [old, current] of [["scute", "turtle_scute"], ["chain", "iron_chain"]] as const) {
    const { result, expected } = renames(line.replaceAll("ID", old), old, current, "1.20.4");
    expect(result).toEqual(expected);
    expect(text(result)).toContain(`minecraft:${current}`);
    expect(text(result)).not.toMatch(new RegExp(`"(?:minecraft:)?${old}"`));
  }
});

// The forms of Java 1.20.5 to 1.21.8, which has only the old name of the chain.
it.each([
  "give @a stone[can_break={blocks:\"minecraft:chain\"}]",
  "give @a stone[minecraft:can_place_on={predicates:[{blocks:[\"chain\",\"minecraft:stone\"]}]}]",
  "give @a chest[container=[{slot:0,item:{id:\"minecraft:chain\",count:1}}]]",
  "give @a chest[block_entity_data={id:\"chest\",Items:[{id:\"minecraft:chain\",count:1}]}]",
  "clear @a stone[can_break={blocks:\"minecraft:chain\"}]",
  'setblock 0 0 0 chest{Items:[{id:"stone",count:1,components:{"minecraft:can_break":{blocks:"minecraft:chain"}}}]}',
  'particle item{item:"minecraft:chain"}',
  'particle item{item:{id:"minecraft:chain"}}',
  'particle block{block_state:"minecraft:chain"}',
  'particle falling_dust{block_state:{Name:"minecraft:chain",Properties:{axis:"x"}}}',
  'summon item 0 0 0 {Item:{id:"minecraft:chain",count:1}}',
  'summon zombie 0 0 0 {equipment:{mainhand:{id:"minecraft:chain",count:1}}}',
  'execute if entity @e[nbt={equipment:{mainhand:{id:"minecraft:chain"}}}]',
  'execute if data entity @s equipment.mainhand{id:"minecraft:chain"}',
])("reads the chain of 1.21.8 in %s (#1461)", line => {
  const { result, expected } = renames(line, "chain", "iron_chain", "1.21.8");
  expect(result).toEqual(expected);
  expect(text(result)).toContain("minecraft:iron_chain");
  // Java 1.21.9 does not know the name.
  expect(text(values(normalized(parse(line, "1.21.9"), "1.21.9")))).not.toContain("iron_chain");
});

it("reads the blocks of CanDestroy and CanPlaceOn, with their states (#1461)", () => {
  const { result, expected } = renames('give @a stone{CanDestroy:["minecraft:chain[axis=x]"],CanPlaceOn:["chain"]}', "chain", "iron_chain", "1.20.4");
  expect(result).toEqual(expected);
  expect(text(result).match(/minecraft:iron_chain/g)).toHaveLength(2);
});

it.each([
  ['give @a stone{mine:{id:"minecraft:scute",Items:[{id:"minecraft:scute"}]}}', "1.20.4"],
  ['data modify storage a:b x set value {Item:{id:"minecraft:chain"}}', "1.20.4"],
  ['summon marker 0 0 0 {data:{Item:{id:"minecraft:chain"}}}', "1.21.8"],
  ['give @a stone[custom_data={can_break:{blocks:"minecraft:chain"}}]', "1.21.8"],
])("keeps the map's own data in %s (#1461)", (line, version) => {
  const result = text(values(normalized(parse(line, version), version)));
  expect(result).not.toMatch(/turtle_scute|iron_chain/);
});
