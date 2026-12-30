import { CommandParser, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { expect, it } from "vitest";
import { losesStandPitch } from "./stand-turns.ts";

const arg = (parser: string, children: Record<string, CommandTreeNode> = {}, extra: Partial<CommandTreeNode> = {}): CommandTreeNode => ({type: "argument", parser, children, ...extra});
const lit = (children: Record<string, CommandTreeNode> = {}, extra: Partial<CommandTreeNode> = {}): CommandTreeNode => ({type: "literal", children, ...extra});
const entity = (amount: string) => ({properties: {type: "entities", amount}});
const end = {executable: true}, next = {redirect: ["execute"]};
const place = () => arg("minecraft:vec3", {rotation: arg("minecraft:rotation", {}, end),
  facing: lit({facingLocation: arg("minecraft:vec3", {}, end), entity: lit({facingEntity: arg("minecraft:entity", {}, {...end, ...entity("single")})})})}, end);
const destination = () => arg("minecraft:entity", {}, {...end, ...entity("single")});
const tp = () => lit({location: place(), destination: destination(), targets: arg("minecraft:entity", {location: place(), destination: destination()}, entity("multiple"))});
const parser = new CommandParser({type: "root", children: {
  say: lit({}, end), tp: tp(), teleport: tp(),
  execute: lit({
    as: lit({targets: arg("minecraft:entity", {}, {...next, ...entity("multiple")})}), at: lit({targets: arg("minecraft:entity", {}, {...next, ...entity("multiple")})}),
    rotated: lit({rot: arg("minecraft:rotation", {}, next)}), run: {type: "literal"},
  }),
}}, {textFormat: "snbt"});
const loses = (source: string) => {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(`${source}: ${parsed.error.message}`);
  return losesStandPitch(toCommandIR(source, parsed.nodes));
};
const stand = "@e[type=armor_stand]";

it.each([
  // The runtime reads these from the stand.
  [`tp ${stand} 1 2 3 40 -60`, undefined], [`tp ${stand} 1 2 3 40 0`, undefined], [`tp ${stand} 1 2 3`, undefined], [`tp ${stand} ~ ~ ~ 40 10.5`, undefined],
  // A number that Bedrock turns to 0 within the tick, or one added to what the stand has.
  [`tp ${stand} 1 2 3 40 10`, "always"], [`teleport ${stand} 1 2 3 40 -0.5`, "always"], [`tp @e[tag=a] 1 2 3 40 5`, "always"],
  [`execute as ${stand} at @s run tp @s ~ ~ ~ ~ ~1`, "always"], [`execute as ${stand} at @s run tp @s ~ ~ ~ ~5 ~`, undefined],
  // It depends on places or on another entity.
  [`tp ${stand} 1 2 3 facing 4 5 6`, "some"], [`tp ${stand} 1 2 3 facing entity @e[limit=1]`, "some"], [`tp ${stand} @e[limit=1]`, "some"],
  [`execute as ${stand} at @a run tp @s ~ ~ ~ ~ ~`, "some"], [`execute as ${stand} at @s rotated 10 5 run tp @s ~ ~ ~ ~ ~`, "some"],
  // Never an armor stand.
  ["tp @a 1 2 3 40 5", undefined], ["tp @e[type=pig] 1 2 3 40 5", undefined], ["execute as @a at @s run tp @s ~ ~ ~ ~ ~5", undefined], ["say", undefined],
] as const)("%s: %s", (command, expected) => { expect(loses(command)).toBe(expected); });
