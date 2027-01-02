// Every number that a rewritten command passes to BE, over all command forms of the Java grammar (#1758).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CommandParser, MappingLookup, rewriteCommand, rewriteNativeCommand, type RewriteContext } from "@je2be/core";
import { parseCommandTree } from "@je2be/converter";
import { paths } from "../packages/bridge/src/paths.ts";
import { executableShapes, executeModifiers, shapeProbes } from "./compatibility-inventory.ts";

const tree = parseCommandTree(readFileSync(paths.commandsReport, "utf8"));
const parser = new CommandParser(tree, { textFormat: "snbt" });
// The check job has no Geyser table. These tables map every ID.
const mappings = new MappingLookup({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [
  { java: { id: "minecraft:stone", states: {} }, bedrock: { id: "minecraft:stone", states: {} } },
], items: [] });
mappings.sound = () => "note.bit";
mappings.particle = () => "minecraft:basic_flame_particle";
const context: RewriteContext = { parser, mappings, blockDefaults: () => undefined };

/** The spellings that BE rejects somewhere. */
const spellings: Record<string, string[]> = {
  "brigadier:float": [".5", "1."], "brigadier:double": [".5", "1."],
  "minecraft:vec3": [".5 1. .5", "1. .5 1.", "~.5 ~-.5 ~1.", "^.5 ^-.5 ^1."], "minecraft:vec2": [".5 1.", "~.5 ~1."],
  "minecraft:rotation": [".5 1.", "~.5 ~1."], "minecraft:angle": [".5", "~1."],
  "minecraft:block_pos": ["~.5 ~-.5 ~1.", "^.5 ^-.5 ^1."], "minecraft:column_pos": ["~.5 ~1."],
};
const unread = /(?:^|[ ~^=-])(?:\.\d|\d+\.(?![\d.]))/;

it("writes no .5 or 1. in any command form that stays a BE command", () => {
  const passed = new Set<string>();
  const forms = [...executableShapes(tree).values()].map(path => ({ path, tail: "" }))
    .concat([...executeModifiers(tree).values()].map(path => ({ path, tail: " run say a" })));
  for (const { path, tail } of forms) for (const [i, { name, node }] of path.entries()) {
    const values = spellings[node.parser ?? ""];
    if (!values) continue;
    const label = `${path[0]!.name === "execute" ? path.slice(0, i).filter(part => part.node.type === "literal").map(part => part.name).join(" ") : path[0]!.name} <${name}>`;
    for (const value of values) {
      const words = path.map((part, k) => k === i ? value : part.node.type === "literal" ? part.name
        : part.node.parser === "minecraft:block_state" || part.node.parser === "minecraft:block_predicate" ? "minecraft:stone"
        : part.node.properties?.registry === "minecraft:entity_type" ? "minecraft:armor_stand" : shapeProbes([part]).commands[0]);
      if (words.includes(undefined)) continue;
      const source = words.join(" ") + tail;
      if (!parser.parse(source).ok) continue;
      for (const result of [rewriteCommand(source, context), rewriteNativeCommand(source, context)]) {
        if (!("command" in result)) continue;
        expect(result.command, source).not.toMatch(unread);
        if (/\b(?:0\.5|1\.0)\b/.test(result.command)) passed.add(label);
      }
    }
  }
  expect([...passed].sort()).toMatchInlineSnapshot(`
    [
      "clone <begin>",
      "clone <destination>",
      "clone <end>",
      "execute facing <pos>",
      "execute if block <pos>",
      "execute if blocks <destination>",
      "execute if blocks <end>",
      "execute if blocks <start>",
      "execute positioned <pos>",
      "execute rotated <rot>",
      "execute unless blocks <destination>",
      "execute unless blocks <end>",
      "execute unless blocks <start>",
      "fill <from>",
      "fill <to>",
      "particle <pos>",
      "playsound <minVolume>",
      "playsound <pitch>",
      "playsound <pos>",
      "playsound <volume>",
      "setblock <pos>",
      "setworldspawn <pos>",
      "spawnpoint <pos>",
      "summon <pos>",
      "teleport <facingLocation>",
      "teleport <location>",
      "teleport <rotation>",
    ]
  `);
});
