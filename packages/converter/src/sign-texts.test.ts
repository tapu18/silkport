import { describe, expect, it } from "vitest";
import { nbt, parseSnbt, type NbtCompound, type RewriteContext } from "@je2be/core";
import { signTextsInChunk } from "./sign-texts.ts";

const ctx = {mappings: {block: () => ({status: "mapped", target: {id: "minecraft:standing_sign", states: {}}})}} as unknown as RewriteContext;
const chunk = (version: number, sign: string): NbtCompound => nbt.compound({
  DataVersion: nbt.int(version), xPos: nbt.int(0), zPos: nbt.int(0), yPos: nbt.int(0),
  sections: nbt.list("compound", [parseSnbt('{Y:0b,block_states:{palette:[{Name:"minecraft:oak_sign",Properties:{rotation:"0",waterlogged:"false"}}]}}')]),
  block_entities: nbt.list("compound", [parseSnbt(`{id:"minecraft:sign",x:1,y:2,z:3,${sign}}`)]),
});
const kept = (version: number, sign: string, world = version) => signTextsInChunk(chunk(version, sign), "minecraft:overworld", ctx, world);

describe("texts of saved signs (#1141)", () => {
  it("keeps only what the converted sign does not show", () => {
    expect(kept(5023, 'front_text:{messages:["a","b","",""]}')).toEqual([]);
    expect(kept(5023, 'front_text:{messages:["a","b","",""],color:"red"},back_text:{messages:["c","","",""]}')).toEqual([["minecraft:overworld 1 2 3", {
      id: "minecraft:standing_sign", front_text: {nbt: expect.stringContaining('red') as string},
    }]]);
    expect(kept(5023, 'front_text:{messages:[{text:"a",insertion:"i"},"","",""]}')[0]?.[1].front_text).toBeDefined();
  });

  it("gives the flag of Java 26.3 to signs of older versions only when the world is loaded there", () => {
    const old = `front_text:{messages:['"a"','""','""','""']}`;
    expect(kept(4189, old)).toEqual([]);
    expect(kept(4189, old, 5023)[0]?.[1]).toEqual({id: "minecraft:standing_sign", op: true});
    expect(kept(5023, 'allow_op_features:1b,front_text:{messages:["a","","",""]}')[0]?.[1].op).toBe(true);
  });
});
