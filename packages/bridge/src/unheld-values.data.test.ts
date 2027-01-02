// Tags and levels written in a command that Bedrock cannot hold (#2291): the line fails when it runs, so the report says so.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CommandParser, functionHostProfile, MappingLookup, RuntimeState, runtimeLineRejection, setIrTextFormat, toCommandIR, type CommandBlockInfo, type CommandTreeNode,
} from "@je2be/core";
import { classifyReason, compileRuntimeChain } from "@je2be/converter";
import { paths } from "./paths.ts";

const long = "x".repeat(256), at = "data modify entity @e[type=armor_stand,limit=1] Tags";
const tags = [
  `${at} append value ""`, `${at} prepend value "${long}"`, `${at} insert 0 value ""`, `${at} set value ["a",""]`, `${at}[0] set value ""`,
  `data merge entity @e[type=armor_stand,limit=1] {Tags:["${long}"]}`,
];
const levels = ["experience set @a 24792 levels", "execute as @a run xp set @s 30000 levels"];
const held = [
  `${at} append value "${long.slice(1)}"`, `${at} append value 5`, `${at} set value []`, `${at} append from storage a:b c`, "data merge entity @e[limit=1] {Tags:[\"a\"]}",
  "data modify entity @e[type=marker,limit=1] data.Tags set value [\"\"]", "experience set @a 24791 levels", "experience set @a 30000 points", "experience add @a 30000 points",
];

describe.skipIf(!existsSync(paths.commandsReport))("values that Bedrock cannot hold", () => {
  const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt", version: "26.3"});
  const rejection = (line: string) => {
    const parsed = parser.parse(line);
    if (!parsed.ok) throw Error(`${line}: ${parsed.error.message}`);
    const ir = toCommandIR(line, parsed.nodes);
    setIrTextFormat(ir, "snbt");
    return runtimeLineRejection(ir, functionHostProfile);
  };
  const tagError = "unsupported entity NBT: Bedrock tags must be nonempty and shorter than 256 characters";
  const levelError = (name: string) => `unsupported runtime command: ${name}: BE keeps at most 24791 levels`;

  it("rejects the lines of functions, which the converter reports", () => {
    for (const line of tags) expect(rejection(line), line).toEqual({kind: "entityNbt", error: tagError});
    expect(levels.map(rejection)).toEqual(["experience", "xp"].map(name => ({kind: "runtimeCommand", error: levelError(name)})));
    for (const line of held) expect(rejection(line), line).toBeUndefined();
  });

  it.skipIf(!existsSync(paths.mappings))("fails only that block of a chain", () => {
    const mappings = new MappingLookup(JSON.parse(readFileSync(paths.mappings, "utf8")));
    const skipped = (command: string) => {
      const blocks = [command, "scoreboard players set #a t 1"].map((text, z) => ({
        dimension: "minecraft:overworld", pos: [0, 0, z], kind: z ? "chain" : "impulse", facing: "south", conditional: false, auto: true, command: text,
      })) as [CommandBlockInfo, CommandBlockInfo];
      const result = compileRuntimeChain(blocks, {parser, mappings, blockDefaults: () => undefined}, "26.3", "snbt", new RuntimeState(), new Map());
      return "reason" in result ? result.reason : result.skipped.map(({reason}) => reason);
    };
    expect(skipped(tags[0]!)).toEqual([tagError]);
    expect(skipped(levels[0]!)).toEqual([levelError("experience")]);
    expect(skipped("experience set @a 24791 levels")).toEqual([]);
    expect([tagError, levelError("xp")].map(error => classifyReason("chain", error)?.code)).toEqual(["CHAIN_ENTITY_NBT", "CHAIN_RUNTIME_COMMAND"]);
  });
});
