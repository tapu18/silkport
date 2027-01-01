import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CommandParser, executeCommand, RuntimeState, runtimeFamilies, toCommandIR, versionRulesFor, type CommandTreeNode, type ExecutionHost } from "@je2be/core";
import { paths } from "./paths.ts";

const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const parse = (source: string) => {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(parsed.error.message);
  return toCommandIR(source, parsed.nodes);
};
const made = {success: true, result: 1, entity: "new"} as const;
const summon = (source: string, overrides: Partial<ExecutionHost> = {}, dataVersion?: number) => {
  const state = new RuntimeState({
    entities: () => [], readBlock: () => undefined, summonEntity: () => made, summonMarker: () => made, summonInteraction: () => made,
    summonDisplay: (...args) => ({...made, ...(args[5] && {passenger: "rider"})}), ...overrides,
  });
  state.versionRules = versionRulesFor(dataVersion);
  for (const team of ["red", "blue"]) state.scores.teams.add(team);
  const {success} = executeCommand(state, parse(source));
  return {success, teams: state.scores.teams};
};

/** The Java side is scenarios/datapack/summon-team. */
describe("the Team of a summon (#2164)", () => {
  it.each(["armor_stand", "pig", "item", "oak_boat", "marker", "interaction", "block_display"])("puts a summoned %s into the team without a warning", type => {
    const source = `summon ${type} ~ ~ ~ {Team:"red"}`;
    expect(summon(source).teams.of("new")).toBe("red");
    const warnings = runtimeFamilies.map(family => family.assess({status: "parsed", ir: parse(source)})).find(({status}) => status === "runtime")?.warnings;
    expect(warnings?.filter(warning => warning.includes("Team"))).toEqual([]);
  });
  it("gives a display and its passenger their own teams", () => {
    const {teams} = summon('summon block_display ~ ~ ~ {Team:"blue",Passengers:[{id:"villager",Team:"red"}]}');
    expect([teams.of("new"), teams.of("rider")]).toEqual(["blue", "red"]);
  });
  it.each([["armor_stand", "red"], ["item", undefined], ["oak_boat", undefined], ["marker", undefined], ["interaction", undefined], ["block_display", undefined]])("puts a %s of Java 26.2 into %s", (type, team) => {
    const {teams} = summon(`summon ${type} ~ ~ ~ {Team:"red"${type === "block_display" ? ',Passengers:[{id:"villager",Team:"blue"}]' : ""}}`, {}, 4903);
    expect([teams.of("new"), teams.of("rider")]).toEqual([team, type === "block_display" ? "blue" : undefined]);
  });
  it.each(['"nowhere"', '""', "1b", '"Red"'])("summons without a team for %s, and makes none", team => {
    const {success, teams} = summon(`summon armor_stand ~ ~ ~ {Team:${team}}`);
    expect([success, teams.of("new"), teams.count]).toEqual([true, undefined, 2]);
  });
  it("adds nobody when the summon fails or leaves no entity", () => {
    for (const result of [{success: false, error: "no"}, {success: true, result: 1}] as const) {
      expect(summon('summon armor_stand ~ ~ ~ {Team:"red"}', {summonEntity: () => result}).teams.size("red")).toBe(0);
    }
  });
});
