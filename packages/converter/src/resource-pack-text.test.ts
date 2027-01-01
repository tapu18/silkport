import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ResourcePackTexts, writeTextPack } from "./resource-pack-text.ts";

const pack = (files: Record<string, unknown>) => new ResourcePackTexts(new Map(Object.entries(files).map(([path, value]) => [path, Buffer.from(typeof value === "string" ? value : JSON.stringify(value))])));
const files = {
  "assets/demo/font/art.json": {providers: [
    {type: "reference", id: "demo:moves"},
    {type: "bitmap", file: "demo:a.png", ascent: 8, chars: ["A\u8001", "\0B"]},
    {type: "minecraft:bitmap", file: "demo:back.png", height: 256, ascent: 8, chars: ["\u80cc\u80cd"]},
    {type: "ttf", file: "demo:x.ttf"},
  ]},
  "assets/demo/font/moves.json": {providers: [{type: "space", advances: {" ": 4, "\u8001": -3, "\u8002": 16, "\u8003": -158, "\u8004": 5, "\u8005": 7}}, {type: "reference", id: "demo:art"}]},
  "assets/demo/font/other.json": {providers: []},
  "assets/demo/lang/en_us.json": {"s.16": "\u8002", "only en": "Same %d", close: "Sneak\nto close", part_1: "one", unused: "x"},
  "assets/demo/lang/ja_jp.json": {close: "\u8002閉じる", ja: "日本語"},
  "assets/other/lang/xx_yy.json": {part_1: "uno"},
};

it("reads advances, pictures and references of fonts, and sorts the keys by whether languages differ", () => {
  expect(pack(files).table).toEqual({
    fonts: {
      "demo:art": {blanks: [["", "\u8001"], [" ", "\u8004"], ["  ", "\u8002\u8003\u8005"]], large: "\u80cc\u80cd"},
      "demo:moves": {blanks: [["", "\u8001"], [" ", "\u8004"], ["  ", "\u8002\u8003\u8005"]], large: "\u80cc\u80cd"},
      "demo:other": {blanks: []},
    },
    texts: {"s.16": "\u8002", "only en": "Same %s", unused: "x"},
    translated: {close: ["demo:art", "demo:moves"], ja: [], part_1: []},
  });
  expect(pack({...files, "assets/minecraft/shaders/core/rendertype_text.fsh": ""}).table.shader).toBe(true);
});

it("keeps what the data of the world can use, and gives every language the texts of en_us", () => {
  const data = JSON.stringify(["title @a title [{\"translate\":\"close\",\"font\":\"demo:art\"},\"\u80cc\"]", "tellraw @a {translate:s.16}", "$tellraw @a {translate:\"part_$(n)\"}"]);
  const {table, languages, issues} = pack(files).used(data)!;
  expect(table).toMatchObject({texts: {"s.16": "\u8002"}, translated: {close: ["demo:art"], part_1: []}});
  expect(Object.keys(table.fonts)).toEqual(["demo:art"]);
  expect(Object.keys(table.texts)).toEqual(["s.16"]);
  expect(issues).toEqual(["フォント demo:art の、1行に収まらない文字 U+80CC は表示しない"]);
  const world = mkdtempSync(join(tmpdir(), "je2be-text-pack-"));
  try {
    writeTextPack(world, languages);
    const texts = join(world, "resource_packs/je2be_text/texts"), read = (name: string) => readFileSync(join(texts, name), "utf8");
    const listed = JSON.parse(read("languages.json")) as string[];
    expect(listed).toHaveLength(30);
    expect(readdirSync(texts).sort()).toEqual(["languages.json", ...listed.map(code => `${code}.lang`)].sort());
    const english = "close=Sneak\\nto close\nclose@demo:art=Sneak\\nto close\npart_1=one\n";
    for (const code of listed) if (!["ja_JP", "xx_YY"].includes(code)) expect(read(`${code}.lang`), code).toBe(english);
    expect(read("ja_JP.lang")).toBe("close=\u8002閉じる\nclose@demo:art=  閉じる\npart_1=one\n");
    expect(read("xx_YY.lang")).toBe(english.replace("one", "uno"));
    expect(JSON.parse(readFileSync(join(world, "world_resource_packs.json"), "utf8"))).toEqual([
      {pack_id: JSON.parse(readFileSync(join(world, "resource_packs/je2be_text/manifest.json"), "utf8")).header.uuid, version: [0, 1, 0]}]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports broken files and writes nothing for a world that uses nothing", () => {
  expect(pack(files).used("[]")).toBeUndefined();
  const broken = pack({...files, "assets/demo/lang/de_de.json": "{", "assets/demo/font/bad.json": "["});
  expect(broken.used(JSON.stringify([`{translate:"close"}`]))!.issues).toHaveLength(2);
});
