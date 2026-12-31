import { expect, it } from "vitest";
import { Scoreboard } from "../../runtime/scores.ts";
import { TeamState } from "./state.ts";

it("keeps each holder in one team, and says whether something changed", () => {
  const teams = new TeamState();
  expect([teams.known, teams.join("a", "red"), teams.add("red"), teams.add("red"), teams.add("blue")]).toEqual([false, false, true, false, true]);
  expect([teams.join("a", "red"), teams.join("a", "red"), teams.join("b", "red"), teams.join("a", "blue")]).toEqual([true, false, true, true]);
  expect(teams.snapshot()).toEqual([["blue", ["a"]], ["red", ["b"]]]);
  expect([teams.leave("b"), teams.leave("b"), teams.empty("red"), teams.empty("blue"), teams.of("a")]).toEqual([true, false, false, true, undefined]);
  teams.join("a", "red");
  expect([teams.remove("red"), teams.remove("red"), teams.of("a"), teams.count]).toEqual([true, false, undefined, 1]);
  // A new team of that name has none of the old members.
  teams.add("red");
  expect([teams.size("red"), teams.takeChanged(), teams.takeChanged(), teams.known]).toEqual([0, true, false, true]);
});

it("restores what it saved, also no team at all, and rejects anything else", () => {
  const saved: [string, string[]][] = [["blue", []], ["red", ["#x", "a"]]], teams = new TeamState();
  teams.restore(saved);
  expect(teams.snapshot()).toEqual(saved);
  const none = new TeamState();
  none.restore([]);
  expect([none.known, none.count]).toEqual([true, 0]);
  for (const bad of [{}, ["red"], [["red"]], [["red", [1]]], [["red", ["a", "a"]]], [["red", ["a"]], ["blue", ["a"]]], [["red", []], ["red", []]]]) expect(() => new TeamState().restore(bad), JSON.stringify(bad)).toThrow("invalid teams");
});

it("is left alone when scores are reset", () => {
  const scores = new Scoreboard();
  scores.teams.add("red");
  scores.teams.join("a", "red");
  scores.reset("a");
  expect(scores.teams.of("a")).toBe("red");
});
