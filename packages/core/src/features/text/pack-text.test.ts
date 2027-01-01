import { expect, it } from "vitest";
import { parseSnbt } from "../../command/snbt.ts";
import { translationParts, type PackTexts } from "./pack-text.ts";
import { toRawText } from "./rawtext.ts";

const pack: PackTexts = {
  fonts: {"minecraft:art": {blanks: [["", "\u8001"], [" ", "\u8004"], ["  ", "\u8002\u8003"]], large: "\u80cc"}, "demo:plain": {blanks: []}},
  texts: {"s.-3": "\u8001", "s.16": "\u8002", "s.4": "\u8004", empty: "", "win": "%s beats %2$s by 100%%", broken: "%s %d"},
  translated: {"close": [], "moved": ["minecraft:art"]},
  shader: true,
};
const show = (text: string, table: PackTexts | undefined = pack) => {
  const {rawtext, issues} = toRawText(parseSnbt(text), {selector: value => ({ok: true, value}), pack: table});
  return {parts: rawtext.rawtext, issues: issues.map(({message}) => message).filter(message => !message.includes("'font'"))};
};
const text = (...parts: string[]) => ({parts: parts.map(part => ({text: part})), issues: []});

it("turns the characters that only move into blanks, in the font that children inherit", () => {
  expect(show(`[{text:"A",font:"art"},{translate:"s.16"},"B",{translate:"s.-3"},{text:"C\u8003D",extra:["\u8004E"]}]`)).toEqual(text("A  BC  D E"));
  expect(show(`{text:"",font:"minecraft:art",extra:[{text:"\u8001a"},{text:"\u8001b",font:"default"}]}`)).toEqual(text("a\u8001b"));
  // Without a font the characters are letters.
  expect(show(`{text:"\u8001"}`)).toEqual(text("\u8001"));
  expect(show(`{translate:"empty"}`)).toEqual(text(""));
});

it("leaves out pictures higher than a line and says so", () => {
  expect(show(`{text:"\u80ccA",font:"art"}`)).toEqual({parts: [{text: "A"}], issues: ["フォント minecraft:art の、1行に収まらない文字 背（U+80CC） を落とした"]});
  expect(show(`{text:"\u80cc",font:"art"}`).parts).toEqual([{text: ""}]);
});

it("fills the arguments of a fixed translation with their own content and the style of the translation", () => {
  expect(show(`{translate:"win",color:"red",with:["X",{score:{name:"#a",objective:"o"}}]}`)).toEqual({
    parts: [{text: "§cX beats "}, {score: {name: "#a", objective: "o"}}, {text: " by 100%"}], issues: []});
  expect(show(`{translate:"win",with:["X"]}`)).toEqual(text("%s beats %2$s by 100%%"));
  expect(show(`{translate:"broken",with:["X","Y"]}`)).toEqual(text("%s %d"));
  expect(translationParts("a%", 0)).toEqual(["a%"]);
});

it("keeps keys that depend on the language, with a text of their own where the font needs one", () => {
  expect(show(`[{translate:"close",font:"art"},{translate:"moved",with:["\u8002A"]},{translate:"moved",font:"default"}]`)).toEqual({
    parts: [{translate: "close"}, {translate: "moved@minecraft:art", with: {rawtext: [{text: "  A"}]}}, {translate: "moved"}], issues: []});
  expect(show(`{translate:"other"}`).issues).toEqual(["翻訳キー 'other' は BE で同じ文になるとは限らない"]);
});

it("drops hexadecimal colors of the pack's fonts only when a shader reads them", () => {
  const source = `[{text:"A",font:"art",color:"#180000"},{text:"B",color:"red"},{text:"C",font:"default"}]`;
  // The color itself is inherited, so a letter of the default font still has it.
  expect(show(source).parts).toEqual([{text: "A§cB§r§0C"}]);
  expect(show(source, {...pack, shader: undefined} as unknown as PackTexts).parts).toEqual([{text: "§0A§r§cB§r§0C"}]);
  expect(show(`{text:"A",color:"#180000"}`).parts).toEqual([{text: "§0A"}]);
  expect(show(`{text:"A",font:"demo:plain",color:"#180000"}`)).toEqual({parts: [{text: "A"}], issues: ["16進の色 #180000 を落とした（同梱パックのシェーダーが位置などの指定に使う）"]});
});
