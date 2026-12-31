import { expect, it } from "vitest";
import { MappingLookup, nbt, RuntimeState, type CommandIR, type NbtTag } from "@je2be/core";
import { ChainAssessment } from "./chain-assessment.ts";
import { frameMapWarnings, namedMaps } from "./frame-maps.ts";

const summon = (type: string, map: number): CommandIR => {
  const item: NbtTag = nbt.compound({id: nbt.string("minecraft:filled_map"), count: nbt.int(1), components: nbt.compound({"minecraft:map_id": nbt.int(map)})});
  return {source: `summon ${type}`, context: [], command: {name: "summon", nodes: [
    {kind: "argument", name: "entity", parser: "minecraft:resource", start: 0, end: 0, value: {kind: "resource", id: `minecraft:${type}`, tag: false}},
    {kind: "argument", name: "nbt", parser: "minecraft:nbt_compound_tag", start: 0, end: 0, value: {kind: "nbt", value: nbt.compound({Item: item})}},
  ]}};
};
const lost = "アイテムの見た目: minecraft:map_id の番号 9 の地図データがワールドになく、額縁の地図は番号も絵もない地図に変わる";

it("finds the numbers of maps in commands of every version and in serialized NBT", () => {
  const texts = ['{id:"minecraft:filled_map",tag:{map:1}}', 'components:{"minecraft:map_id":2}', "filled_map[map_id=3]", 'Item.components."minecraft:map_id" set value 4', "Item.tag.map set value 5",
    JSON.stringify(JSON.stringify([["minecraft:map_id", ["object", ["type", "int"], ["value", 6]]]])), "{bitmap:7,map_scale:8}"];
  expect(texts.map(text => [...namedMaps(text)])).toEqual([[1], [2], [3], [4], [5], [6], []]);
});

it("reports the maps of summoned frames that the world has no data for", () => {
  const maps = new Set([5]);
  expect(frameMapWarnings(summon("glow_item_frame", 9), maps)).toEqual([lost]);
  expect(frameMapWarnings(summon("item_frame", 5), maps)).toEqual([]);
  expect(frameMapWarnings(summon("item", 9), maps)).toEqual([]);
});

it("reports them for a line of a command block too", () => {
  const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: [{javaId: "minecraft:filled_map", bedrockId: "minecraft:filled_map"}]});
  const assess = (map: number) => new ChainAssessment({ctx: {mappings, savedMaps: new Set([5])} as never, grammarVersion: "26.3", functions: new RuntimeState(), datapackNative: new Map(), single: true})
    .assessBlock(summon("item_frame", map), false).unresolved;
  expect([assess(5), assess(9)]).toEqual([undefined, lost]);
});
