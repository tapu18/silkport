import { expect, it } from "vitest";
import type { Coordinate } from "../../command/arguments.ts";
import type { CommandIR, ParsedNode } from "../../command/parser.ts";
import { rewriteRuntimeNative } from "../../command/runtime-native.ts";
import { evaluatesInRuntime, executeCommand, RuntimeState } from "../../runtime/command.ts";
import type { Position } from "../../runtime/context.ts";
import { areaChunks, forceloadRuntime, namedTickingArea, splitArea, tickingAreaName, type ChunkArea } from "./command.ts";

const column = (name: string, text: string): ParsedNode => ({kind: "argument", name, parser: "minecraft:column_pos", start: 0, end: 0, value: {kind: "coordinates",
  coordinates: text.split(" ").map((token): Coordinate => token.startsWith("~") ? {kind: "relative", value: Number(token.slice(1))} : {kind: "absolute", value: Number(token)})}});
const line = (operation: string, from?: string, to?: string): CommandIR => ({source: "forceload", context: [], command: {name: "forceload", nodes: [
  {kind: "literal", name: operation, start: 0, end: 0}, ...(from ? [column("from", from)] : []), ...(to ? [column("to", to)] : []),
]}});

/** Runs a line and collects the BE commands. Bedrock takes `capacity` more areas. */
function run(ir: CommandIR, position: Position = [0, 0, 0], capacity = 10) {
  const commands: string[] = [];
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, runNative: (command, _context, source) => {
    const native = rewriteRuntimeNative(command, source);
    if (native.status !== "rewritten") throw Error(JSON.stringify(native));
    commands.push(native.command);
    const area = namedTickingArea(native.command.split(" ").at(-1)!);
    return commands.length <= capacity ? {success: true, result: area ? areaChunks(area) : 0} : {success: false, error: "failed"};
  }});
  return {result: executeCommand(state, ir, undefined, {position, rotation: [0, 0], anchor: "feet", dimension: "minecraft:overworld"}), commands};
}

it("resolves relative coordinates from the position of the command, rounding down (scenarios/convert/forceload-relative.java.json)", () => {
  expect(run(line("add", "~ ~"), [-16.5, 0, 31.9])).toEqual({result: {success: true, result: 1}, commands: ["tickingarea add -32 0 16 -17 0 31 je2be_fl_n2_p1_n2_p1"]});
  expect(run(line("add", "~0.6 ~", "~20 40"), [-16.5, 0, 31.9])).toEqual({result: {success: true, result: 4}, commands: ["tickingarea add -16 0 16 15 0 47 je2be_fl_n1_p1_p0_p2"]});
  expect(run(line("remove", "~ ~"), [-16.5, 0, 31.9]).commands).toEqual(["tickingarea remove je2be_fl_n2_p1_n2_p1"]);
});

it("splits what one ticking area cannot hold, and removes the same parts", () => {
  const parts = (operation: string) => run(line(operation, "0 0", "191 303"));
  const added = parts("add"), removed = parts("remove");
  expect(added.result).toEqual({success: true, result: 228});
  expect(added.commands).toHaveLength(3);
  expect(removed.commands).toEqual(added.commands.map(command => `tickingarea remove ${command.split(" ").at(-1)}`));
  // Only the parts that Bedrock accepted count.
  expect(run(line("add", "0 0", "191 303"), undefined, 1).result).toEqual({success: true, result: 96});
  expect(run(line("add", "0 0", "191 303"), undefined, 0).result).toEqual({success: false, error: "failed"});
});

it("covers every area up to Java's limit with at most three disjoint parts", () => {
  for (let width = 1; width <= 256; width++) for (let depth = 1; width * depth <= 256; depth++) {
    const area: ChunkArea = {minX: -5, minZ: 7, maxX: width - 6, maxZ: depth + 6}, parts = splitArea(area);
    const chunks = new Set(parts.flatMap(part => {
      const keys = [];
      for (let x = part.minX; x <= part.maxX; x++) for (let z = part.minZ; z <= part.maxZ; z++) keys.push(`${x} ${z}`);
      return keys;
    }));
    const fits = parts.length <= 3 && parts.every(part => areaChunks(part) < 100);
    if (!fits || chunks.size !== width * depth || parts.reduce((sum, part) => sum + areaChunks(part), 0) !== chunks.size) throw Error(`${width}x${depth}`);
  }
});

it("reads the range back from the name of an area", () => {
  const area: ChunkArea = {minX: -12, minZ: 0, maxX: 3, maxZ: 40};
  expect(namedTickingArea(tickingAreaName(area))).toEqual(area);
  expect(namedTickingArea("je2be_fl_p0_p0_p0")).toBeUndefined();
});

it("fails like Java beyond 256 chunks and outside the world", () => {
  expect(run(line("add", "~ ~", "~255 ~256"))).toEqual({result: {success: false, error: "too many chunks in the specified area (maximum 256, but specified 272)"}, commands: []});
  expect(run(line("add", "~1 ~"), [29999999, 0, 0])).toEqual({result: {success: false, error: "that position is out of this world"}, commands: []});
  expect(run(line("add", "~ ~"), [-30000000, 0, 0]).commands).toHaveLength(1);
});

it("counts the chunks of small ranges too, and passes `remove all` on", () => {
  expect(run(line("add", "0 0", "143 175"))).toEqual({result: {success: true, result: 99}, commands: ["tickingarea add 0 0 0 143 0 175 je2be_fl_p0_p0_p8_p10"]});
  const all: CommandIR = {source: "forceload remove all", context: [], command: {name: "forceload", nodes: [{kind: "literal", name: "remove", start: 10, end: 16}, {kind: "literal", name: "all", start: 17, end: 20}]}};
  expect(run(all).commands).toEqual(["tickingarea remove_all"]);
});

it("reports the limits, and does not run `query`", () => {
  for (const ir of [line("query"), line("query", "~ ~")]) expect(evaluatesInRuntime(ir)).toBe(false);
  const warnings = (ir: CommandIR) => forceloadRuntime.assess({status: "parsed", ir}).warnings;
  expect(warnings(line("add", "~ ~"))).toEqual([expect.stringContaining("最大10領域")]);
  expect(warnings(line("add", "0 0", "159 159"))).toEqual([expect.stringMatching(/2領域に分ける$/)]);
  expect(warnings(line("add", "0 0", "255 256"))).toEqual([]);
});
