// #2202: blocks that no BE command can name. The line must be reported, not written as a syntax error.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { CommandParser, MappingLookup, RuntimeState, rewriteCommand, rewriteNativeCommand, type CommandTreeNode, type MappingTables, type RewriteContext } from "@je2be/core";
import { compileRuntimeChain, loadBlockDefaults } from "@je2be/converter";
import { paths, repoRoot } from "./paths.ts";

const tables = JSON.parse(readFileSync(paths.mappings, "utf8")) as MappingTables;
const ctx: RewriteContext = {
  parser: new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt", version: "26.3"}),
  blockDefaults: loadBlockDefaults(paths.blocksReport),
  mappings: new MappingLookup(tables),
};
const results = JSON.parse(readFileSync(join(repoRoot, "poc/command-block-ids/results.bedrock.json"), "utf8")) as {name: string; form?: string; ids: string[] | number}[];
const rejected = results.filter(({name}) => name === "rejected").map(({ids}) => ids as string[]);
const unnamed = new Set(rejected[0]);

it("measured every block ID of the table, with the same answer for each form of command", () => {
  expect(results).toContainEqual({name: "total", ids: new Set(tables.blocks.map(({bedrock}) => bedrock.id)).size});
  expect(rejected).toHaveLength(7);
  for (const ids of rejected) expect(ids).toEqual(rejected[0]);
  expect(unnamed.size).toBe(40);
});

it("reports each setblock and fill that places one of them, and no other block for this reason", () => {
  const first = new Map(tables.blocks.map(row => [row.bedrock.id, row.java] as const));
  const reported = new Set<string>();
  for (const [id, {id: java, states}] of first) {
    const block = `${java}[${Object.entries(states).map(([key, value]) => `${key}=${value}`).join(",")}]`;
    for (const command of [`setblock 0 0 0 ${block}`, `fill 0 0 0 1 0 0 ${block}`]) {
      for (const result of [rewriteCommand(command, ctx), rewriteNativeCommand(command, ctx)]) {
        const reason = "issues" in result ? result.issues.find(issue => issue.message.includes("BE のコマンドで指定できない")) : undefined;
        if (reason) reported.add(id);
        expect(reason !== undefined, command).toBe(unnamed.has(id));
        if (reason) expect(result, command).toMatchObject({status: "unsupported", issues: [{severity: "unsupported", message: expect.stringContaining(id)}]});
      }
    }
  }
  expect([...reported].sort()).toEqual([...unnamed]);
});

it("reports conditions on them too, and still places the single slab", () => {
  const double = "red_wool_slab[type=double]";
  for (const command of [`fill 0 0 0 1 0 0 stone replace ${double}`, `execute if block 0 0 0 ${double} run say x`, `execute unless block 0 0 0 ${double} run say x`,
    `clone 0 0 0 1 0 0 5 0 0 filtered ${double}`, "execute if block 0 0 0 test_block run say x"]) {
    expect(rewriteCommand(command, ctx), command).toMatchObject({status: "unsupported", issues: [{message: expect.stringContaining("BE のコマンドで指定できない")}]});
  }
  expect(rewriteNativeCommand("clone 0 0 0 1 0 0 5 0 0 filtered test_block force", ctx)).toMatchObject({status: "unsupported"});
  expect(rewriteCommand("setblock 0 0 0 red_wool_slab", ctx)).toMatchObject({status: "rewritten", issues: []});
  expect(rewriteCommand("setblock 0 0 0 oak_slab[type=double]", ctx)).toMatchObject({status: "rewritten", issues: []});
});

it("names the command block in the chain that the runtime runs", () => {
  const blocks = ["setblock 0 0 0 red_wool_slab[type=double]", "say x"].map((command, z) => ({
    dimension: "minecraft:overworld", pos: [0, 0, z] as [number, number, number], kind: z ? "chain" as const : "impulse" as const, facing: "south" as const,
    conditional: false, auto: true, trackOutput: false, command,
  }));
  expect(compileRuntimeChain([blocks[0]!, blocks[1]!], ctx, "26.3", "snbt", new RuntimeState(), new Map()))
    .toMatchObject({skipped: [{reason: expect.stringContaining("red_wool_double_slab")}]});
});
