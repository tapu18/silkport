import { describe, expect, it } from "vitest";
import { CommandParser, type CommandTreeNode } from "../../command/parser.ts";
import { rewriteCommand, type RewriteContext } from "../../command/rewrite.ts";
import { MappingLookup } from "../../mappings/mappings.ts";

const argument = (parser: string, children: Record<string, CommandTreeNode> = {}): CommandTreeNode => ({ type: "argument", parser, executable: true, children });
const tree: CommandTreeNode = { type: "root", children: { playsound: { type: "literal", children: {
  sound: argument("minecraft:resource_location", { master: { type: "literal", executable: true, children: {
    targets: argument("minecraft:entity", { pos: argument("minecraft:vec3", { volume: argument("brigadier:float", {
      pitch: argument("brigadier:float", { minVolume: argument("brigadier:float") }),
    }) }) }),
  } } }),
} }, stopsound: { type: "literal", children: { targets: argument("minecraft:entity", Object.fromEntries(["*", "master", "music"].map((name) => [name, {
  type: "literal", ...(name !== "*" && { executable: true }), children: { sound: argument("minecraft:resource_location") },
}]))) } } } };
const context: RewriteContext = {
  parser: new CommandParser(tree, { textFormat: "json" }), blockDefaults: () => undefined,
  mappings: new MappingLookup({
    schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [], items: [],
    sounds: { "minecraft:plain": "be.plain", "minecraft:both": "be.both", "minecraft:pitch": "be.pitch", "minecraft:volume": "be.volume" },
    soundAdjustments: { "minecraft:both": { volume: 0.6, pitch: 1.8 }, "minecraft:pitch": { pitch: 0.5 }, "minecraft:volume": { volume: 0.5 } },
  }),
};
const rewrite = (command: string) => {
  const result = rewriteCommand(command, context);
  if (result.status === "invalid") throw new Error(result.message);
  return result;
};

describe("playsound volume and pitch factors (#993)", () => {
  it.each([
    ["playsound both", "playsound be.both @s ~ ~ ~ 0.6 1.8"],
    ["playsound both master", "playsound be.both @s ~ ~ ~ 0.6 1.8"],
    ["playsound both master @a", "playsound be.both @a ~ ~ ~ 0.6 1.8"],
    ["playsound both master @a 1. 2 .5", "playsound be.both @a 1.0 2 0.5 0.6 1.8"],
    ["playsound both master @a ~ ~ ~ .5", "playsound be.both @a ~ ~ ~ 0.3 1.8"],
    ["playsound both master @a ~ ~ ~ 1 0.7", "playsound be.both @a ~ ~ ~ 0.6 1.26"],
    ["playsound both master @a ~ ~ ~ 0 0 0", "playsound be.both @a ~ ~ ~ 0 0 0"],
    ["playsound both master @a ~ ~ ~ 1 1 .0000001", "playsound be.both @a ~ ~ ~ 0.6 1.8 0.00000006"],
    ["playsound pitch master @a", "playsound be.pitch @a ~ ~ ~ 1 0.5"],
    ["playsound pitch master @a ~ ~ ~ 4 1 1", "playsound be.pitch @a ~ ~ ~ 4 0.5 1"],
    ["playsound volume master @a", "playsound be.volume @a ~ ~ ~ 0.5"],
    ["playsound volume master @a ~ ~ ~ 1 1.5", "playsound be.volume @a ~ ~ ~ 0.5 1.5"],
  ])("%s", (java, bedrock) => {
    const result = rewrite(java);
    expect(result).toMatchObject({ status: "rewritten", command: bedrock });
    expect(result.issues).toHaveLength(2);
  });

  it("keeps a volume above 1, which sets the distance, and warns", () => {
    const result = rewrite("playsound both master @a ~ ~ ~ 4 1 0.5");
    expect(result).toMatchObject({ status: "rewritten", command: "playsound be.both @a ~ ~ ~ 4 1.8 0.3" });
    expect(result.issues).toContainEqual({ severity: "warning", message: expect.stringContaining("1 を超える音量") });
  });

  it.each([
    ["playsound plain", "playsound be.plain @s ~ ~ ~"],
    ["playsound plain master @a", "playsound be.plain @a ~ ~ ~"],
    ["playsound plain master @a ~ ~ ~ 4 .5 1", "playsound be.plain @a ~ ~ ~ 4 0.5 1"],
  ])("leaves a sound without factors as before: %s", (java, bedrock) => {
    expect(rewrite(java)).toMatchObject({ status: "rewritten", command: bedrock });
  });
});

describe("stopsound (#1940)", () => {
  it.each([
    ["stopsound @a", "stopsound @a"],
    ["stopsound @a[distance=..5]", "stopsound @a[r=5]"],
    ["stopsound @a * plain", "stopsound @a be.plain"],
  ])("without a loss: %s", (java, bedrock) => {
    expect(rewrite(java)).toMatchObject({ command: bedrock, issues: [] });
  });

  it.each([
    ["stopsound @a master plain", "stopsound @a be.plain", "カテゴリ master を指定できない"],
    ["stopsound @a[distance=..5] music", "stopsound @a[r=5]", "カテゴリ music だけを止められない"],
    ["stopsound @a * example:a/b", 'stopsound @a "example:a/b"', "対応のないサウンド example:a/b"],
    ["stopsound @a master missing", 'stopsound @a "minecraft:missing"', "対応のないサウンド minecraft:missing"],
  ])("with a warning: %s", (java, bedrock, message) => {
    expect(rewrite(java)).toMatchObject({ status: "rewritten", command: bedrock, issues: [{ severity: "warning", message: expect.stringContaining(message) }] });
  });
});
