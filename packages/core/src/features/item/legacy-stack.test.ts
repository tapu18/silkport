import { expect, it } from "vitest";
import { parseSnbt } from "../../command/snbt.ts";
import { compactText } from "../text/nbt-format.ts";
import { copyStacks } from "./legacy-stack.ts";

const text = (tag: Parameters<typeof compactText>[0]) => compactText(tag, true);
const same = (tag: Parameters<typeof compactText>[0], snbt: string) => expect(text(tag)).toBe(text(parseSnbt(snbt, "json")));
const legacy = (snbt: string, at: "stack" | "display" | "root" = "stack") => copyStacks(parseSnbt(snbt, "json"), { to: "legacy", at });
const modern = (snbt: string, at: "stack" | "display" | "root" = "stack", merged = false) => copyStacks(parseSnbt(snbt, "json"), { to: "modern", at }, merged);

/** The keys in the order that a copy to the old form writes them. */
const PAIRS: [name: string, modern: string, legacy: string][] = [
  ["a plain stack", '{id:"minecraft:apple",Slot:3b,count:5}', '{id:"minecraft:apple",Slot:3b,Count:5b}'],
  ["own keys, damage and a model", '{id:"minecraft:stick",count:1,components:{"minecraft:custom_data":{key:7s,Items2:[1]},"minecraft:damage":4,"minecraft:custom_model_data":12}}',
    '{id:"minecraft:stick",Count:1b,tag:{key:7s,Items2:[1],Damage:4,CustomModelData:12}}'],
  ["nested bundles", '{id:"minecraft:bundle",count:1,components:{"minecraft:bundle_contents":[{id:"minecraft:red_bundle",count:1,components:{"minecraft:bundle_contents":[{id:"minecraft:emerald",count:4}]}},{id:"minecraft:stone",count:2}]}}',
    '{id:"minecraft:bundle",Count:1b,tag:{Items:[{id:"minecraft:red_bundle",Count:1b,tag:{Items:[{id:"minecraft:emerald",Count:4b}]}},{id:"minecraft:stone",Count:2b}]}}'],
  ["a name and lore", `{id:"minecraft:stick",count:1,components:{"minecraft:custom_name":'"N"',"minecraft:lore":['"L"']}}`, `{id:"minecraft:stick",Count:1b,tag:{display:{Name:'"N"',Lore:['"L"']}}}`],
  ["the owner of a head", '{id:"minecraft:player_head",count:1,components:{"minecraft:profile":{name:"P",id:[I;1,2,3,4]}}}', '{id:"minecraft:player_head",Count:1b,tag:{SkullOwner:{Name:"P",Id:[I;1,2,3,4]}}}'],
  ["a component without an old form", '{id:"minecraft:stick",count:1,components:{"minecraft:item_name":"x"}}', '{id:"minecraft:stick",Count:1b,components:{"minecraft:item_name":"x"}}'],
];
it.each(PAIRS)("copies %s to the form of Java 1.20.4 and back", (_name, now, old) => {
  same(legacy(now), old);
  const back = modern(old);
  if (back.type !== "compound") throw new Error("not a stack");
  // The order of the keys does not matter.
  const keys = (snbt: string) => { const tag = parseSnbt(snbt, "json"); return tag.type === "compound" ? [...tag.value].map(([key, value]) => [key, text(value)]).sort() : []; };
  expect([...back.value].map(([key, value]) => [key, text(value)]).sort()).toEqual(keys(now));
});

it("copies lists and the stacks below a root, and leaves other keys", () => {
  same(legacy('[{id:"a",count:1},{}]'), '[{id:"a",Count:1b},{}]');
  same(legacy('{Tags:["x"],Item:{id:"a",count:2},data:{id:"b",count:3}}', "root"), '{Tags:["x"],Item:{id:"a",Count:2b},data:{id:"b",count:3}}');
  same(legacy('{x:1,Items:[{Slot:0b,id:"a",count:2}]}', "root"), '{x:1,Items:[{Slot:0b,id:"a",Count:2b}]}');
  // An empty hand holds its place, but a container has no empty stacks.
  same(modern('{HandItems:[{},{id:"a",Count:1b}],Items:[{},{id:"a",Count:1b}]}', "root"), '{HandItems:[{},{id:"a",count:1}],Items:[{id:"a",count:1}]}');
});

it("loads a copied stack as Java 1.20.4 does", () => {
  for (const empty of ['{id:"a"}', '{id:"a",Count:0b}', '{id:"a",Count:"x"}', "{Count:1b}", '{id:"a",Count:256}']) same(modern(empty), "{}");
  same(modern('{id:"a",Count:259}'), '{id:"a",count:3}');
  // Stored by a world that was converted before #1762.
  same(modern('{id:"a",count:70}'), '{id:"a",count:70}');
  // A key without a conversion gets a name that the host refuses.
  same(modern('{id:"a",Count:1b,tag:{AttributeModifiers:[]}}'), '{id:"a",count:1,components:{"tag.AttributeModifiers":[]}}');
  // Own `Items` of another item are no bundle contents.
  same(modern('{id:"a",Count:1b,tag:{key:1b}}'), '{id:"a",count:1,components:{"minecraft:custom_data":{key:1b}}}');
});

it("merges a part of a stack without the keys that it does not name", () => {
  same(modern("{Count:5b,tag:{other:8s}}", "stack", true), '{count:5,components:{"minecraft:custom_data":{other:8s}}}');
  same(modern("{tag:{other:8s}}", "stack", true), '{components:{"minecraft:custom_data":{other:8s}}}');
});

it("writes the model number of a display as floats", () => {
  same(modern('{id:"a",Count:1b,tag:{CustomModelData:5}}', "display"), '{id:"a",count:1,components:{"minecraft:custom_model_data":{floats:[5f]}}}');
  same(legacy('{id:"a",count:1,components:{"minecraft:custom_model_data":{floats:[5f]}}}', "display"), '{id:"a",Count:1b,tag:{CustomModelData:5}}');
});

it("writes the name and lore of 26.3 as the JSON text of Java 1.20.4 (#824)", () => {
  same(legacy('{id:"a",count:1,components:{"minecraft:custom_name":{text:"Key",color:"red",italic:0b},"minecraft:lore":["one",{"text":"two",bold:1b}]}}', "display"),
    `{id:"a",Count:1b,tag:{display:{Name:'{"text":"Key","color":"red","italic":false}',Lore:['"one"','{"text":"two","bold":true}']}}}`);
  // Commands of these versions wrote JSON text, which stays as it is.
  same(legacy(`{id:"a",count:1,components:{"minecraft:custom_name":'"Key"'}}`), `{id:"a",Count:1b,tag:{display:{Name:'"Key"'}}}`);
});
