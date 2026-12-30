import { describe, expect, it } from "vitest";
import { signRules } from "../../command/version.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { parseSnbt } from "../../command/snbt.ts";
import { signLiteral } from "./sign-text.ts";
import { blankSign, loadSign, shownCharacters, shownExactly, shownSide, signFace, signLine, signNbt } from "./sign.ts";

const newest = {json: false, gated: true, compact: false}, json = {json: true, gated: false, compact: true};
const tag = (source: string): NbtTag => parseSnbt(source), root = (source: string) => tag(source) as NbtCompound;
const side = (messages: string, rest = "") => root(`{front_text:{messages:${messages}${rest}}}`);

describe("sign text NBT (#1141)", () => {
  it("picks the rules of the Java version", () => {
    expect(signRules(undefined)).toBeUndefined();
    expect(signRules(5002)).toBeUndefined();
    expect(signRules(4189)).toEqual({json: true, gated: false, compact: true});
    expect(signRules(4325)).toEqual({json: false, gated: false, compact: true});
    expect(signRules(4903)).toEqual({json: false, gated: false, compact: false});
  });

  it("blanks a side it cannot decode, and keeps the old one in the JSON versions", () => {
    const before = loadSign(side('["a","b","c","d"]', ',color:"red",has_glowing_text:1b'), blankSign(), newest);
    expect(before.front_text).toMatchObject({color: "red", glow: true});
    for (const broken of [side('["a","b","c"]'), root("{front_text:{}}"), root("{front_text:3}"), root("{}")]) {
      expect(loadSign(broken, before, newest).front_text).toEqual(blankSign().front_text);
      expect(loadSign(broken, before, json).front_text).toEqual(before.front_text);
    }
    const longer = loadSign(side('["a","b","c","d","e"]', ',color:"nope"'), before, newest).front_text;
    expect([longer.messages.length, longer.color, longer.glow]).toEqual([4, "black", false]);
  });

  it("resolves lines only with the flag since Java 26.3", () => {
    const resolve = () => nbt.string("7"), lines = side('["a","b","c","d"]');
    expect(loadSign(lines, blankSign(), newest, resolve).front_text.messages[0]).toEqual(nbt.string("a"));
    lines.value.set("allow_op_features", nbt.byte(1));
    expect(loadSign(lines, blankSign(), newest, resolve).front_text.messages[0]).toEqual(nbt.string("7"));
    const old = loadSign(side(`['"a"','"b"','"c"','"d"']`), blankSign(), json, resolve);
    expect([old.front_text.messages[0], old.op]).toEqual([nbt.string("7"), false]);
  });

  it("saves lines as JSON with sorted keys up to 1.21.4", () => {
    const sign = loadSign(side(`['{"text":"a","color":"red"}','"b"','{"text":"c"}','""']`), blankSign(), json);
    const messages = (signNbt(sign, true).value.get("front_text") as NbtCompound).value.get("messages");
    expect(messages).toEqual(nbt.list("string", ['{"color":"red","text":"a"}', '"b"', '"c"', '""'].map(nbt.string)));
    expect(signLine(nbt.string("{broken"), true)).toBeUndefined();
  });

  it("shows components, and knows which of them the shown text gives back", () => {
    const load = (messages: string) => loadSign(side(messages), blankSign(), newest).front_text;
    const face = (messages: string) => signFace(load(messages)), exact = (messages: string) => shownExactly(load(messages), face(messages));
    expect(face('["a","","c",""]')).toBe("a\n\nc\n");
    expect(exact('["a","","c",""]')).toBe(true);
    expect(exact('["a",{text:"b",color:"red"},"c",""]')).toBe(true);
    // The newline at the end of the last line would be taken for Chunker's.
    for (const messages of ['["a","b","c","d\\n"]', '["a\\nb","","",""]', '[{text:"a",insertion:"i"},"","",""]', '[{text:"a",click_event:{action:"run_command",command:"say a"}},"","",""]']) expect(exact(messages), messages).toBe(false);
    // Unresolved components show nothing, and a selector shows itself.
    expect(face('[{score:{name:"@s",objective:"t"}},{selector:"@a"},"",""]')).toBe("\n@a\n\n");
    expect(typeof face('[{translate:"item.minecraft.stick"},"","",""]')).toBe("object");
  });

  it("reads the text of players and of Chunker", () => {
    const lines = (text: string) => shownSide(text, "black").messages.map(line => line.value);
    expect(lines("a")).toEqual(["a", "", "", ""]);
    expect(lines("a\nb\nc\nd\n")).toEqual(["a", "b", "c", "d"]);
    expect(lines("a\nb\nc\nd\ne")).toEqual(["a", "b", "c", "d\ne"]);
    expect(shownCharacters("§ca§r \n\n")).toBe("a");
  });

  it("names what a literal cannot show", () => {
    const path = [{kind: "key" as const, key: "front_text"}, {kind: "key" as const, key: "messages"}];
    const literal = (source: string) => signLiteral(path, tag(source), false);
    expect(literal('["a","b","c",{score:{name:"@s",objective:"t"}}]')).toEqual({warnings: []});
    expect(literal('[{text:"a",click_event:{action:"run_command",command:"say a"}},"","",""]').warnings.join()).toContain("クリック");
    expect(literal('[{keybind:"key.jump"},"","",""]').reason).toContain("sign text: ");
    expect(signLiteral(undefined, tag("{front_text:{has_glowing_text:1b}}"), false).warnings.join()).toContain("発光");
    expect(signLiteral([{kind: "key", key: "Items"}], tag('{keybind:"x"}'), false)).toEqual({warnings: []});
  });
});
