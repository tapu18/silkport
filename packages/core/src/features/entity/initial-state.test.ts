import { expect, it } from "vitest";
import { parseSnbt } from "../../command/snbt.ts";
import { deserializeStorage } from "../../command/ir-codec.ts";
import { prepareEntityInitialState, initialEntityKeys } from "./initial-state.ts";
const prepare = (source: string, type = "minecraft:armor_stand", format: "json" | "snbt" = "snbt") => {
  const nbt = parseSnbt(source);
  if (nbt.type !== "compound") throw Error("expected compound");
  return prepareEntityInitialState(type, nbt, format);
};
it("records all ten frequent keys and rejects unavailable behavior with a reason", () => {
  const {state, issues} = prepare('{Invulnerable:1b,PersistenceRequired:1b,DeathLootTable:"minecraft:empty",Invisible:1b,NoGravity:1b,Marker:1b,Health:8f,Silent:1b,NoAI:1b,CustomName:"Hello"}');
  expect(state).toMatchObject({persistent:true,invisible:true,noGravity:true,health:8,name:{display:"Hello"}});
  expect(issues.map(i => i.field)).toEqual(["Invulnerable","DeathLootTable","Marker","Health","Silent","NoAI"]);
  expect(issues.every(i => i.reason.length > i.field.length)).toBe(true);
  expect(Object.keys(initialEntityKeys)).toContain("active_effects");
});
it("normalizes modern and legacy static names identically and preserves styles", () => {
  const modern = prepare('{CustomName:{text:"Hi",color:"gold"}}');
  const legacy = prepare(`{CustomName:'{"text":"Hi","color":"gold"}'}`, "minecraft:pig", "json");
  expect(legacy).toEqual(modern);
  expect(deserializeStorage(modern.state.name!.stored!).value.get("name")).toEqual(parseSnbt('{text:"Hi",color:"gold"}'));
});
it("diagnoses unsupported type, malformed fields and dynamic names independently", () => {
  const {state, issues} = prepare('{Invisible:1b,PersistenceRequired:"yes",Health:-1f,CustomName:{selector:"@s"}}', "minecraft:pig");
  expect(state).toEqual({});
  expect(issues.map(i => i.field)).toEqual(["Invisible","PersistenceRequired","Health","CustomName"]);
  expect(prepare('{Invisible:0b,PersistenceRequired:0b}').state).toEqual({invisible:false,persistent:false});
});
it("records equipment by Script API slot with Java item IDs and diagnoses what it omits (#671)", () => {
  const {state, issues} = prepare('{equipment:{head:{id:"minecraft:diamond_helmet",count:1},feet:{id:"golden_boots",components:{"minecraft:damage":3}},mainhand:{id:"minecraft:stick",count:2,components:{"minecraft:custom_name":"x"}},offhand:{id:"minecraft:air"},body:{id:"minecraft:diamond_horse_armor"}}}');
  expect(state.equipment).toEqual([
    {slot: "Head", type: "minecraft:diamond_helmet", count: 1},
    {slot: "Feet", type: "minecraft:golden_boots", count: 1, damage: 3},
    {slot: "Mainhand", type: "minecraft:stick", count: 2, stack: {id: "minecraft:stick", amount: 2, name: "x"}},
  ]);
  expect(issues.map(i => i.field)).toEqual(["equipment.Body"]);
  expect(prepare('{equipment:"x"}').issues).toEqual([{field: "equipment", reason: "equipment: expected a compound"}]);
});
it("keeps the components of equipment and names what the wearer does not show (#1166)", () => {
  const {state, issues} = prepare('{equipment:{head:{id:"minecraft:iron_helmet",components:{"minecraft:custom_data":{a:1},"minecraft:damage":4,"minecraft:enchantments":{protection:1},"minecraft:lock":{}}},chest:{id:"minecraft:written_book",components:{"minecraft:written_book_content":{title:"t",author:"a",pages:[]}}}}}');
  const [head, chest] = state.equipment!;
  expect(head).toMatchObject({slot: "Head", damage: 4, stack: {id: "minecraft:iron_helmet", damage: 4, enchantments: [["minecraft:protection", 1]]}});
  expect(deserializeStorage(head!.stack!.components!)).toEqual(parseSnbt('{"minecraft:custom_data":{a:1}}'));
  expect(chest).toEqual({slot: "Chest", type: "minecraft:written_book", count: 1});
  expect(issues.map(({field, reason}) => [field, reason])).toEqual([
    ["equipment.Head", "minecraft:iron_helmet の minecraft:lock の追加データを省略"],
    ["equipment.Head", "装備のアイテムの効果: minecraft:enchantments は BE で再現しない"],
    ["equipment.Chest", "minecraft:written_book の追加データを省略"],
  ]);
});
it("keeps Invulnerable of mobs and says why other types lose it (#971)", () => {
  for (const type of ["minecraft:cow", "minecraft:villager", "minecraft:zombie"]) expect(prepare("{Invulnerable:1b}", type)).toEqual({state: {invulnerable: true}, issues: []});
  for (const type of ["minecraft:armor_stand", "minecraft:minecart", "minecraft:oak_boat", "minecraft:end_crystal", "minecraft:item"]) {
    expect(prepare("{Invulnerable:1b}", type)).toEqual({state: {}, issues: [{field: "Invulnerable", reason: expect.stringMatching(/^Invulnerable: Bedrock /)}]});
    expect(prepare("{Invulnerable:0b}", type)).toEqual({state: {}, issues: []});
  }
  expect(prepare('{Invulnerable:"x"}', "minecraft:cow").issues).toEqual([{field: "Invulnerable", reason: "Invulnerable: expected an integer boolean"}]);
});
it("stops the types that Bedrock can stop (#1179, #1295, #1306)", () => {
  expect(prepare("{NoAI:1b}", "minecraft:copper_golem")).toEqual({state: {noAi: true}, issues: []});
  expect(prepare("{NoAI:0b}", "minecraft:copper_golem")).toEqual({state: {noAi: false}, issues: []});
  expect(prepare("{NoAI:1b}", "minecraft:warden")).toMatchObject({state: {}, issues: [{field: "NoAI", reason: expect.stringMatching(/^NoAI: .*minecraft:warden$/)}]});
  for (const type of ["minecraft:cat", "minecraft:villager", "minecraft:evoker"]) expect(prepare("{NoAI:1b}", type)).toEqual({state: {noAi: true}, issues: []});
});
it("keeps the custom data that Java keeps: of every type since 1.21.5, and only of markers before (#1050)", () => {
  for (const type of ["minecraft:pig", "minecraft:item", "minecraft:end_crystal"]) {
    const {state, issues} = prepare("{data:{a:1L,b:[I;1]}}", type);
    expect([deserializeStorage(state.data!), issues]).toEqual([parseSnbt("{a:1L,b:[I;1]}"), []]);
    for (const [source, format] of [["{data:{a:1}}", "json"], ["{data:{}}", "snbt"], ["{data:1}", "snbt"]] as const) expect(prepare(source, type, format)).toEqual({state: {}, issues: []});
  }
  // Markers and interactions read it from their own NBT.
  for (const type of ["minecraft:marker", "minecraft:interaction"]) expect(prepare("{data:{a:1}}", type).state).toEqual({});
});
it("reads the oxidation and the wax of a copper golem as Java does (#1188)", () => {
  const golem = (source: string) => prepare(source, "minecraft:copper_golem");
  for (const weather of ["exposed", "weathered", "oxidized"]) {
    expect(golem(`{weather_state:"${weather}"}`)).toEqual({state: {golem: {weather}}, issues: []});
    expect(golem(`{weather_state:"${weather}",next_weather_age:-2L}`)).toEqual({state: {golem: {weather, waxed: true}}, issues: []});
  }
  for (const source of ['{weather_state:"unaffected"}', '{weather_state:"rusty"}', '{weather_state:"minecraft:exposed"}', "{weather_state:2,next_weather_age:-1L}", '{next_weather_age:"-2"}']) expect(golem(source)).toEqual({state: {}, issues: []});
  expect(golem("{next_weather_age:-2}").state).toEqual({golem: {waxed: true}});
  for (const age of ["1L", "-2.9d"]) expect(golem(`{next_weather_age:${age}}`)).toEqual({state: {}, issues: [{field: "next_weather_age", reason: expect.stringMatching(/^next_weather_age: /), approximation: true}]});
  const saved = parseSnbt('{weather_state:"exposed",next_weather_age:530000L}');
  if (saved.type !== "compound") throw Error("expected compound");
  expect(prepareEntityInitialState("minecraft:copper_golem", saved, "snbt", true)).toEqual({state: {golem: {weather: "exposed"}}, issues: []});
  expect(prepare('{weather_state:"exposed",next_weather_age:5L}', "minecraft:cow")).toEqual({state: {}, issues: []});
});
