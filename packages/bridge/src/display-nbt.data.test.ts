// Display NBT through `data` and `execute store` (#890), run against the recorded Java results without a server.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CommandParser, executeCommand, evaluatesInRuntime, functionHostProfile, nbtToPlain, normalizeCommandIR, parseSnbt, runtimeLineRejection, setIrTextFormat, toCommandIR,
  type CommandTreeNode, type NbtCompound,
} from "@je2be/core";
import { paths } from "./paths.ts";
import { displayWorld } from "./scenario/display-host.ts";
import { loadScenarios, readGolden } from "./scenario/load.ts";

describe.skipIf(!existsSync(paths.commandsReport))("display NBT", () => {
  const tree = JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode;
  const parser = new CommandParser(tree, {textFormat: "snbt", version: "26.3"});
  const parse = (line: string) => {
    const parsed = parser.parse(line);
    if (!parsed.ok) throw Error(`${line}: ${parsed.error.message}`);
    return toCommandIR(line, parsed.nodes);
  };
  const rejection = (line: string) => runtimeLineRejection(parse(line), functionHostProfile)?.error;

  it.each(["datapack/display-nbt", "datapack/display-text-nbt"])("matches every result and value Java recorded in %s", id => {
    const scenario = loadScenarios().find(entry => entry.id === id)!;
    const golden = readGolden(scenario)!.state;
    const {add, blocks, state} = displayWorld();
    const run = (line: string) => executeCommand(state, parse(line));
    for (const line of scenario.setup) {
      const stand = /^summon (armor_stand|marker) (\S+) (\S+) (\S+) (\{.*\})$/.exec(line);
      const block = /^setblock (\S+ \S+ \S+) \w+(\{.*\})$/.exec(line);
      if (stand) add(`minecraft:${stand[1]}`, [Number(stand[2]) + 0.5, Number(stand[3]), Number(stand[4]) + 0.5], parseSnbt(stand[5]!) as NbtCompound);
      else if (block) blocks.set(block[1]!, parseSnbt(block[2]!) as NbtCompound);
      else expect(run(line), line).toMatchObject({success: true});
    }
    for (const action of scenario.actions) if ("run" in action) {
      const result = run(action.run);
      expect("error" in result && /unsupported/.test(result.error) ? result.error : "", action.run).toBe("");
    }
    expect(Object.fromEntries(state.scores.objectives.get("r")!)).toEqual(golden.scores!.r);
    expect(nbtToPlain(state.storage.get("p:d"))).toEqual(golden.storage!["p:d"]);
  });

  it("names the field a display cannot hold", () => {
    for (const [line, reason] of [
      ["data merge entity @s {start_interpolation:0,transformation:[0.5f,-0.5f,0f,0f,0.5f,0.5f,0f,0f,0f,0f,1f,0f,0f,0f,0f,1f]}", "transformation: matrix decomposition"],
      ["data modify entity @s {} merge value {transformation:[1f,1f,0f,0f,0f,1f,0f,0f,0f,0f,1f,0f,0f,0f,0f,1f]}", "transformation: matrix decomposition"],
      ["data modify entity @s text set value {keybind:\"key.jump\"}", "text: keybind"],
      ["data merge entity @s {text:[\"a\",{nbt:\"b[\",storage:\"c:d\"}]}", "text: nbt text component: invalid NBT path b["],
      ["data modify entity @s text set value {nbt:\"Brain\",entity:\"@p\"}", "text: nbt text component: entity NBT path Brain is not supported"],
      ["data modify entity @s text set value {selector:\"@e[nbt={Health:1f}]\"}", "text.selector: the selector @e[nbt={Health:1f}] is not supported"],
      ["data modify entity @s {} set value {text:\"a\"}", "data modify ... set cannot replace an entity's whole NBT"],
      ["data modify entity @s {} merge value {Glowing:1b,text:\"a\"}", "Glowing: the Java outline flag"],
    ] as const) {
      expect(rejection(line), line).toContain(`unsupported entity NBT: ${reason}`);
      expect(evaluatesInRuntime(parse(line)), line).toBe(false);
    }
  });

  it("names the nbt component that the text of a display cannot resolve (#1963)", () => {
    const summon = (text: string) => rejection(`summon text_display ~ ~ ~ {text:${text}}`);
    expect(summon("{nbt:\"v\",storage:\"a:b\"}")).toBeUndefined();
    expect(summon("{nbt:\"Tags\",entity:\"@s\"}")).toContain("text: nbt text component: @s is not supported in the text of a summoned display");
    expect(summon("{nbt:\"CustomName\",block:\"~ ~ ~\"}")).toContain("text: nbt text component: ");
    const old = parse("data merge entity @s {text:'{\"nbt\":\"Items[0].Count\",\"block\":\"~ ~ ~\"}'}");
    setIrTextFormat(old, "json");
    expect(runtimeLineRejection(old, functionHostProfile)?.error).toContain("the older key Count is not converted");
  });

  it("reports a component that only becomes known when the line runs, and keeps the text (#1963)", () => {
    const {state, held} = displayWorld();
    const run = (line: string) => executeCommand(state, parse(line));
    run("summon text_display 0 0 0 {text:\"a\"}");
    run("data modify storage a:b t set value {nbt:\"Brain\",entity:\"@s\"}");
    expect(run("data modify entity @e[limit=1] text set from storage a:b t"))
      .toEqual({success: false, error: expect.stringContaining("unsupported entity NBT: text: nbt text component: entity NBT path Brain is not supported")});
    expect(nbtToPlain(held.get("1")!.display!)).toMatchObject({text: "a"});
  });

  it("reports a matrix that only becomes known when the line runs, and keeps the display", () => {
    const {state, held} = displayWorld();
    const run = (line: string) => executeCommand(state, parse(line));
    run("summon item_display 0 0 0 {transformation:{scale:[2f,2f,2f]}}");
    run("data modify storage a:b m set value [1f,1f,0f,0f,0f,1f,0f,0f,0f,0f,1f,0f,0f,0f,0f,1f]");
    const before = held.get("1")!.display;
    expect(run("data modify entity @e[limit=1] transformation set from storage a:b m"))
      .toEqual({success: false, error: expect.stringContaining("unsupported entity NBT: transformation: matrix decomposition")});
    expect(held.get("1")!.display).toBe(before);
  });

  it("rejects older block states whose value is not known at conversion", () => {
    const normalize = (line: string) => {
      const ir = parse(line), result = normalizeCommandIR(ir, "26.2");
      return result.ok ? runtimeLineRejection(result.ir, functionHostProfile) ?? "ok" : result.reason;
    };
    for (const line of [
      "data merge entity @s {block_state:{Properties:{axis:\"x\"}}}",
      "data modify entity @s block_state.Name set value \"minecraft:stone\"",
      "data modify entity @s block_state set from storage a:b c",
      "data modify storage a:b c set from entity @s block_state",
      "execute if data entity @s {block_state:{Name:\"minecraft:stone\"}}",
      "execute if data entity @s {block_state:{Properties:{axis:\"x\"}}}",
      "execute if data entity @s {block_state:{Name:\"minecraft:oak_log\",id:\"minecraft:oak_log\"}}",
      "execute if data entity @s {block_state:\"minecraft:stone\"}",
      "execute if data entity @s {Tags:[\"a\"]}.block_state.Name",
      "data get entity @s {block_state:{Name:\"minecraft:oak_log\",Properties:{axis:\"x\"}}}.view_range",
    ]) expect(normalize(line), line).toContain("block_state");
    for (const line of [
      "data modify entity @s block_state set from entity @p block_state",
      "data modify entity @s block_state.Properties.axis set value \"x\"",
      "execute if data entity @s block_state",
      "execute if data entity @s {block_state:{Name:\"minecraft:oak_log\",Properties:{axis:\"x\"}}}",
      "execute unless data entity @s {block_state:{Name:\"minecraft:oak_log\",Properties:{axis:\"x\"}}}.block_state.Properties.axis",
    ]) expect(normalize(line), line).toBe("ok");
  });
});
