import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@minecraft/server", () => ({
  SignSide: {Front: "Front", Back: "Back"}, DyeColor: {Red: "Red", Silver: "Silver", LightBlue: "LightBlue"},
  system: {}, world: {getDynamicPropertyIds: () => [], getDynamicProperty: () => undefined},
}));
import type { Block, BlockSignComponent } from "@minecraft/server";
import { nbt, parseSnbt, serializeStorage, type NbtCompound, type NbtTag, type SignTextTable } from "@je2be/core";
import { editSign, forgetSignText, readSign, setSignTexts, SignTextRegistry } from "./sign-nbt.ts";
import { placedSignClicks, setSignClickRegistry, SignClickRegistry } from "./sign-clicks.ts";

const property = "je2be:sign_text:", key = "minecraft:overworld 1 2 3";
const stored = new Map<string, string>();
const save = (name: string, value: string | undefined) => { if (value === undefined) stored.delete(name); else stored.set(name, value); };
const start = (initial: SignTextTable = []) => setSignTexts(new SignTextRegistry(initial, [...stored].map(([name, value]): [string, string] => [name.slice(property.length), value]), save));
/** Behaves as measured: a string reads back exactly, a raw text only as raw text. */
function fakeSign() {
  const text: Record<string, unknown> = {Front: "", Back: ""}, dye: Record<string, unknown> = {};
  const sign = {
    isWaxed: false, setWaxed(value: boolean) { sign.isWaxed = value; },
    getText: (side: string) => typeof text[side] === "string" ? text[side] : undefined, getRawText: (side: string) => typeof text[side] === "string" ? undefined : text[side],
    setText(value: unknown, side: string) { text[side] = value; }, getTextDyeColor: (side: string) => dye[side], setTextDyeColor(value: unknown, side: string) { dye[side] = value; },
  };
  return {sign: sign as unknown as BlockSignComponent, text, dye};
}
const block = {typeId: "minecraft:standing_sign", location: {x: 1, y: 2, z: 3}, dimension: {id: "minecraft:overworld"}} as unknown as Block;
const set = (sign: BlockSignComponent, source: string) => editSign(block, sign, [1, 2, 3], root => {
  for (const [name, value] of (parseSnbt(source) as NbtCompound).value) root.value.set(name, value);
  return {success: true, result: 1};
}, undefined);
const lines = (sign: BlockSignComponent): NbtTag[] => readSign(block, sign).front_text.messages;

describe("text of signs in the world (#1141)", () => {
  beforeEach(() => { stored.clear(); start(); });

  it("keeps nothing for a text that Bedrock gives back", () => {
    const {sign, text, dye} = fakeSign();
    set(sign, '{front_text:{messages:["a",{text:"b",color:"red"},"",""],color:"light_gray"},is_waxed:1b}');
    expect([text.Front, dye.Front, sign.isWaxed, stored.size]).toEqual(["a\n§cb§r\n\n", "Silver", true, 0]);
    expect(readSign(block, sign).front_text).toMatchObject({color: "light_gray", messages: [nbt.string("a"), parseSnbt('{text:"b",color:"red"}'), nbt.string(""), nbt.string("")]});
  });

  it("keeps the rest over a restart until the sign shows another text", () => {
    const {sign, text} = fakeSign();
    set(sign, '{front_text:{messages:[{text:"a",insertion:"i"},"","",""],has_glowing_text:1b}}');
    expect([...stored.keys()]).toEqual([property + key]);
    start();
    expect(readSign(block, sign).front_text.glow).toBe(true);
    expect(lines(sign)[0]).toEqual(parseSnbt('{text:"a",insertion:"i"}'));
    text.Front = "player";
    expect(readSign(block, sign).front_text).toMatchObject({glow: false, messages: [nbt.string("player"), nbt.string(""), nbt.string(""), nbt.string("")]});
    forgetSignText("minecraft:overworld", {x: 1, y: 2, z: 3});
    expect(stored.size).toBe(0);
  });

  it("uses a converted sign while it has the same characters, and remembers that it was replaced", () => {
    const {sign, text} = fakeSign();
    const table: SignTextTable = [[key, {id: "minecraft:standing_sign", front_text: {nbt: serializeStorage(parseSnbt('{messages:["a",{text:"b",color:"red"},"",""],color:"black",has_glowing_text:1b}'))}}]];
    start(table);
    text.Front = "a\n§c§lb\n\n\n";
    expect([readSign(block, sign).front_text.glow, lines(sign)[1]]).toEqual([true, parseSnbt('{text:"b",color:"red"}')]);
    set(sign, '{front_text:{messages:["x","","",""]}}');
    expect(stored.get(property + key)).toBe("null");
    start(table);
    expect(lines(sign)[0]).toEqual(nbt.string("x"));
  });

  it("changes nothing when a text is longer than Bedrock allows", () => {
    const {sign, text} = fakeSign();
    set(sign, '{back_text:{messages:["old","","",""]}}');
    expect(() => set(sign, `{front_text:{messages:["new","","",""]},back_text:{messages:["${"x".repeat(510)}","","",""]}}`)).toThrow("longer than 512");
    expect([text.Front, text.Back]).toEqual(["", "old\n\n\n"]);
    set(sign, `{front_text:{messages:["${"x".repeat(509)}","","",""]}}`);
    expect((text.Front as string).length).toBe(512);
  });

  it("drops the clicks of the lines that changed", () => {
    const clicks = new SignClickRegistry([], [], () => {});
    setSignClickRegistry(clicks);
    const {sign} = fakeSign();
    set(sign, '{front_text:{messages:["a","b","",""]}}');
    const click = (line: number) => ({line, commands: []}) as never;
    placedSignClicks("minecraft:overworld", [1, 2, 3], {front: [click(0), click(1)], back: []} as never);
    set(sign, '{front_text:{messages:["z","b","",""]}}');
    expect(clicks.get(key)?.front.map(entry => entry.line)).toEqual([1]);
    set(sign, '{front_text:{messages:["z","y","",""]}}');
    expect(clicks.get(key)).toBeUndefined();
    setSignClickRegistry(undefined);
  });
});
