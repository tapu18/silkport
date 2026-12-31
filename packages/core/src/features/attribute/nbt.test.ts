import { expect, it } from "vitest";
import { normalizeCommandIR } from "../../command/normalize-command.ts";
import type { CommandIR } from "../../command/parser.ts";
import { parseSnbt } from "../../command/snbt.ts";
import { child } from "../../java/world.ts";
import type { NbtCompound } from "../../nbt/nbt.ts";
import { prepareEntityInitialState } from "../entity/initial-state.ts";
import { readAttributeNbt } from "./nbt.ts";
import { ownSpeed } from "./value.ts";

const read = (type: string, list: string, saved = false) => readAttributeNbt(`minecraft:${type}`, child(parseSnbt(`{a:${list}}`) as NbtCompound, "a"), saved);

it("leaves out what Java saves although nothing changed it, and what the state of the mob gives", () => {
  expect(read("zombie", '[{id:"minecraft:armor",base:2d},{id:"minecraft:movement_speed",base:0.23000000417232513d},{id:"minecraft:max_health",base:20d}]')).toEqual({losses: []});
  expect(read("pig", '[{id:"minecraft:movement_speed",base:0.25d,modifiers:[{id:"minecraft:effect.speed",amount:0.4d,operation:"add_multiplied_total"}]}]')).toEqual({losses: []});
  // 1.20.4 saved this default as a float.
  expect(read("armor_stand", '[{id:"movement_speed",base:0.699999988079071d}]')).toEqual({losses: []});
  // A wither skeleton that spawns by itself has 4.
  expect(read("wither_skeleton", '[{id:"attack_damage",base:2d}]').attributes).toEqual({attack_damage: {base: 2}});
});

it("keeps the modifiers and bases that Java draws, without a warning", () => {
  const drawn = '[{id:"minecraft:follow_range",base:35d,modifiers:[{id:"minecraft:random_spawn_bonus",amount:0.01d,operation:"add_multiplied_base"}]},{id:"minecraft:spawn_reinforcements",base:0.05d}]';
  expect(read("zombie", drawn, true)).toEqual({
    attributes: {follow_range: {modifiers: {"minecraft:random_spawn_bonus": {amount: 0.01, operation: "add_multiplied_base"}}}, spawn_reinforcements: {base: 0.05}}, losses: [],
  });
  expect(read("zombie", drawn).losses).toEqual([expect.stringMatching(/^attribute spawn_reinforcements: /)]);
  expect(read("zombie", '[{id:"minecraft:spawn_reinforcements",base:1d}]', true).losses).toHaveLength(1);
});

it("warns about the attributes that Bedrock does not show, and trusts a health with its maximum", () => {
  expect(read("cow", '[{id:"minecraft:max_health",base:40d},{id:"minecraft:follow_range",base:3d},{id:"minecraft:luck",base:1d}]')).toEqual({
    attributes: {max_health: {base: 40}, follow_range: {base: 3}}, losses: [expect.stringMatching(/^attribute follow_range: /)],
  });
  const issues = (type: string, nbt: string) => prepareEntityInitialState(type, parseSnbt(nbt) as NbtCompound).issues.map(({field}) => field);
  expect(issues("minecraft:cow", '{Health:33f,attributes:[{id:"max_health",base:40d}]}')).toEqual([]);
  expect(issues("minecraft:cow", "{Health:33f}")).toEqual(["Health"]);
  expect(issues("minecraft:armor_stand", '{Health:33f,attributes:[{id:"max_health",base:40d}]}')).toEqual(["Health"]);
  expect(read("item", '[{id:"minecraft:max_health",base:40d}]')).toEqual({losses: []});
});

it("changes the attributes of passengers too", () => {
  const value = parseSnbt('{Passengers:[{id:"minecraft:cow",Attributes:[{Name:"generic.max_health",Base:40d}]}]}');
  const ir: CommandIR = {source: "", context: [], command: {name: "summon", nodes: [{kind: "argument", name: "nbt", start: 0, end: 0, value: {kind: "nbt", value}}]}};
  const result = normalizeCommandIR(ir, "1.20.4");
  expect(result.ok && (result.ir.command!.nodes[0]!.value as {value: NbtCompound}).value)
    .toEqual(parseSnbt('{Passengers:[{id:"minecraft:cow",attributes:[{id:"minecraft:max_health",base:40d}],Health:10f}]}'));
});

it("knows the speed that Bedrock's own one stands for (poc/attribute-nbt)", () => {
  expect([ownSpeed("minecraft:horse", 0.158), ownSpeed("minecraft:panda", 0.07), ownSpeed("minecraft:zombie", 0.23)]).toEqual([0.158, 0.07, 0.23000000417232513]);
  expect(ownSpeed("minecraft:magma_cube", 0.75, 4)).toBeCloseTo(0.6, 10);
});
