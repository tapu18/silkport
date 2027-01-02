import { expect, it } from "vitest";
import { CommandParser, toCommandIR, type CommandTreeNode } from "../../command/parser.ts";
import { RuntimeState, executeCommand } from "../../runtime/command.ts";
import { assessScore } from "./capability.ts";
import { autoUpdateLoss, numberFormatLoss, renderTypeLoss } from "./display.ts";

const literal = (children?: CommandTreeNode["children"]): CommandTreeNode => ({type: "literal", ...(children ? {children} : {executable: true})});
const argument = (parser: string, children?: CommandTreeNode["children"]): CommandTreeNode => ({type: "argument", parser, executable: true, ...(children ? {children} : {})});
const parser = new CommandParser({type: "root", children: {scoreboard: literal({objectives: literal({
  add: literal({objective: argument("minecraft:objective", {criteria: argument("minecraft:objective_criteria")})}),
  modify: literal({objective: argument("minecraft:objective", {
    numberformat: {...literal({blank: literal(), fixed: literal({contents: argument("minecraft:component")}), styled: literal({style: argument("minecraft:style")})}), executable: true},
    rendertype: literal({hearts: literal(), integer: literal()}),
    displayautoupdate: literal({value: argument("brigadier:bool")}),
  })}),
}), players: literal({display: literal({numberformat: literal({targets: argument("minecraft:score_holder", {objective: argument("minecraft:objective", {blank: literal()})})})})})})}}, {textFormat: "snbt", version: "26.3"});
const ir = (source: string) => {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(`${source}: ${parsed.error.message}`);
  return toCommandIR(source, parsed.nodes);
};
const assess = (source: string) => assessScore({status: "parsed", ir: ir(source)});

it("runs the criteria that the runtime counts or reads, and names the others (#810)", () => {
  for (const criterion of ["health", "food", "level", "armor", "playerKillCount", "minecraft.used:minecraft.carrot_on_a_stick", "minecraft.custom:minecraft.jump", "custom:damage_taken", "minecraft.crafted:minecraft.stick"]) {
    expect(assess(`scoreboard objectives add a ${criterion}`), criterion).toMatchObject({status: "runtime", warnings: []});
  }
  expect(assess("scoreboard objectives add a minecraft.custom:minecraft.damage_resisted")).toMatchObject({status: "runtime", warnings: [expect.stringContaining("full resistance")]});
  for (const criterion of ["air", "xp", "minecraft.custom:minecraft.walk_one_cm", "minecraft.picked_up:minecraft.stone"]) {
    expect(assess(`scoreboard objectives add a ${criterion}`), criterion).toMatchObject({status: "unsupported", reason: `unsupported score form: criterion ${criterion}`});
  }
});

it("runs the number format of an objective with a warning, and keeps the scores (#810)", () => {
  const state = new RuntimeState();
  state.scores.addObjective("a");
  state.scores.set("x", "a", 17);
  for (const format of ["", " blank", " blank", ' fixed {text:"-"}', " styled {color:red}"]) {
    const line = `numberformat${format}`;
    expect(assess(`scoreboard objectives modify a ${line}`), line).toMatchObject({status: "runtime", warnings: [numberFormatLoss]});
    expect(executeCommand(state, ir(`scoreboard objectives modify a ${line}`)), line).toEqual({success: true, result: 0});
    expect(executeCommand(state, ir(`scoreboard objectives modify missing ${line}`)), line).toMatchObject({success: false});
  }
  expect(state.scores.get("x", "a")).toBe(17);
});

it("runs the render type and the display auto-update with a warning (#2267)", () => {
  const state = new RuntimeState();
  state.scores.addObjective("a");
  for (const [setting, loss] of [["rendertype hearts", renderTypeLoss], ["rendertype integer", renderTypeLoss], ["displayautoupdate true", autoUpdateLoss], ["displayautoupdate false", autoUpdateLoss]] as const) {
    expect(assess(`scoreboard objectives modify a ${setting}`), setting).toMatchObject({status: "runtime", warnings: [loss]});
    expect(executeCommand(state, ir(`scoreboard objectives modify a ${setting}`)), setting).toEqual({success: true, result: 0});
    expect(executeCommand(state, ir(`scoreboard objectives modify missing ${setting}`)), setting).toMatchObject({success: false});
  }
});

it("creates a missing score as 0 when setting or clearing the number format of a holder (#2267)", () => {
  const state = new RuntimeState();
  state.scores.addObjective("a");
  state.scores.set("x", "a", 17);
  for (const [holder, format] of [["x", " blank"], ["y", " blank"], ["z", ""]] as const) {
    const line = `scoreboard players display numberformat ${holder} a${format}`;
    expect(assess(line), line).toMatchObject({status: "runtime", warnings: [numberFormatLoss]});
    expect(executeCommand(state, ir(line)), line).toEqual({success: true, result: 1});
  }
  expect(["x", "y", "z"].map(holder => state.scores.get(holder, "a"))).toEqual([17, 0, 0]);
  expect(executeCommand(state, ir("scoreboard players display numberformat * a"))).toEqual({success: true, result: 3});
  expect(executeCommand(state, ir("scoreboard players display numberformat w missing blank"))).toMatchObject({success: false});
});
