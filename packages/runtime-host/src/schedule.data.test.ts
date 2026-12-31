import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  advanceScheduledTick, CommandParser, deserializeCommandIR, executeCommand, isNoResult, nbtToPlain, RuntimeState, serializeCommandIR, toCommandIR,
  type CommandTreeNode, type ExecutionHost,
} from "@je2be/core";
import { paths } from "../../bridge/src/paths.ts";
import { loadScenarios, readGolden } from "../../bridge/src/scenario/load.ts";
import type { NormalizedState } from "../../bridge/src/scenario/types.ts";
import { commitState, restoreState, type Properties } from "./persistence.ts";

const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const scenarios = loadScenarios();

function parse(source: string) {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(`${source}: ${parsed.error.message}`);
  return toCommandIR(source, parsed.nodes);
}

it.each(["schedule", "schedule-units", "schedule-day", "schedule-restart"])("%s matches the Java golden data", id => {
  const scenario = scenarios.find(s => s.id === `datapack/${id}`)!;
  const values = new Map<string, string>();
  const properties: Properties = {
    get: key => values.get(key),
    set(key, value) {
      if (value === undefined) values.delete(key);
      else values.set(key, value);
    },
  };
  const host: ExecutionHost = {
    entities: () => [],
    readBlock: () => undefined,
    writeBlock: () => { throw Error("unexpected block write"); },
  };
  let state = new RuntimeState(host);
  const loadDatapack = () => {
    for (const [name, lines] of Object.entries(scenario.datapack!.functions)) state.functions.set(name, lines.map(parse));
    for (const [name, tag] of Object.entries(scenario.datapack!.functionTags ?? {})) {
      state.functionTags.set(name, tag.values.map(value => typeof value === "string" ? value : value.id));
    }
  };
  const run = (line: string) => expect(executeCommand(state, parse(line)), line).toMatchObject({success: true});

  for (const line of scenario.setup) run(line);
  loadDatapack();
  for (const action of scenario.actions) {
    if ("run" in action) run(action.run);
    else if ("ticks" in action) {
      for (let tick = 0; tick < action.ticks; tick++) {
        // Scheduled functions that end without `return` complete with no result (#468).
        for (const {id, result} of advanceScheduledTick(state)) expect(isNoResult(result) || result.success, id).toBe(true);
      }
    } else if ("restart" in action) {
      commitState(properties, state);
      state = restoreState(properties, host)!;
      loadDatapack();
    } else throw Error("unexpected command block action");
  }

  const actual: NormalizedState = {};
  const {observe} = scenario;
  if (observe.scores) actual.scores = Object.fromEntries(observe.scores.map(key => [key, Object.fromEntries(state.scores.objectives.get(key) ?? [])]));
  if (observe.storage) actual.storage = Object.fromEntries(observe.storage.map(key => [key, nbtToPlain(state.storage.get(key))]));
  expect(actual).toEqual(readGolden(scenario)!.state);
});

it("de-duplicates append, replaces by default, and lets a callback clear a later callback on the same tick", () => {
  const state = new RuntimeState();
  state.functions.set("test:a", []);
  state.functions.set("test:b", []);
  state.functions.set("test:cancel", [parse("schedule clear test:b")]);
  state.functionTags.set("test:a", ["test:b"]);
  const run = (line: string) => executeCommand(state, parse(line));

  expect(run("schedule function test:a 1t append")).toEqual({success: true, result: 1});
  for (const line of [
    "schedule function test:cancel 2t append",
    "schedule function test:b 2t append",
    "schedule function #test:a 2t append",
    "schedule function test:a 2t",
    "schedule function test:a 2t append",
  ]) expect(run(line), line).toEqual({success: true, result: 2});
  expect(run("schedule function test:a 0t")).toMatchObject({success: false});
  expect(advanceScheduledTick(state)).toEqual([]);
  expect(advanceScheduledTick(state).map(({id}) => id)).toEqual(["test:cancel", "test:b", "test:a"]);
  expect(run("schedule clear test:b")).toMatchObject({success: false});
  expect(run("schedule function test:a 0.0249999999s")).toEqual({success: true, result: 3});
  expect(run("schedule function test:a 2147483648t")).toEqual({success: true, result: 2});
});

it("answers time query from the runtime tick and the host's world time (#737)", () => {
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, worldTime: () => ({timeOfDay: 13000, day: 5})});
  const run = (line: string) => executeCommand(state, parse(line));
  expect(run("time query gametime")).toEqual({success: true, result: 0});
  advanceScheduledTick(state);
  advanceScheduledTick(state);
  expect(run("time query gametime")).toEqual({success: true, result: 2});
  // Java before 26.1 has the literals daytime and day; 26.3 parses `daytime` as a timeline, which does not exist.
  const legacy = (option: string) => {
    const source = `time query ${option}`;
    return toCommandIR(source, [
      {kind: "literal", name: "time", start: 0, end: 4},
      {kind: "literal", name: "query", start: 5, end: 10},
      {kind: "literal", name: option, start: 11, end: source.length},
    ]);
  };
  expect(executeCommand(state, legacy("daytime"))).toEqual({success: true, result: 13000});
  expect(executeCommand(state, legacy("day"))).toEqual({success: true, result: 5});
  expect(run("time query daytime")).toMatchObject({success: false});
  run("scoreboard objectives add timing dummy");
  expect(run("execute store result score #a timing run time query gametime")).toMatchObject({success: true});
  expect(state.scores.objectives.get("timing")?.get("#a")).toBe(2);
  expect(executeCommand(new RuntimeState({entities: () => [], readBlock: () => undefined}), legacy("day"))).toMatchObject({success: false});
});

it("answers the clock and timelines of Java 26.x from the host's world time (#829)", () => {
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, worldTime: () => ({timeOfDay: 5000, day: 17})});
  const run = (line: string) => executeCommand(state, parse(line));
  const failed = {success: false};
  for (const [query, result] of [["time", 413000], ["minecraft:day", 5000], ["day repetition", 17], ["villager_schedule", 5000], ["moon", 29000], ["moon repetition", 2],
    ["early_game", 413000], ["early_game repetition", 0]] as const) {
    expect(run(`time query ${query}`), query).toEqual({success: true, result});
    expect(run(`time of overworld query ${query}`), query).toEqual({success: true, result});
    // The Nether has no default clock, and these timelines are not of the End's.
    expect(run(`execute in the_nether run time query ${query}`), query).toMatchObject(failed);
    expect(run(`execute in the_nether run time of overworld query ${query}`), query).toEqual({success: true, result});
    expect(run(`execute in the_end run time query ${query}`), query).toMatchObject(failed);
    expect(run(`time of the_end query ${query}`), query).toMatchObject(failed);
  }
  // Java takes the clock modulo the largest int, but the position and count from the whole value.
  const late = new RuntimeState({entities: () => [], readBlock: () => undefined, worldTime: () => ({timeOfDay: 11648, day: 89478})});
  expect(["time", "early_game", "day", "day repetition"].map(query => executeCommand(late, parse(`time query ${query}`)))).toEqual([1, 1, 11648, 89478].map(result => ({success: true, result})));
});

it("gives Java's results of delegated changes of the clock, the weather and the difficulty (#1942)", () => {
  let time = 30000, paused = false, difficulty: "easy" | "hard" = "easy";
  const native: string[] = [];
  const state = new RuntimeState({
    entities: () => [], readBlock: () => undefined, worldTime: () => ({timeOfDay: time % 24000, day: Math.floor(time / 24000)}),
    clockPaused: () => paused, difficulty: () => difficulty,
    runNative: (_command, _context, source) => {
      native.push(source);
      const line = source.replace(/^execute in \S+ run /, "").replace("time of overworld", "time");
      if (/^time set/.test(line)) time = Number(line.slice(9));
      else if (/^time add/.test(line)) time += Number(line.slice(9));
      else if (/^time (?:pause|resume)/.test(line)) paused = line === "time pause";
      else if (/^difficulty/.test(line)) difficulty = line.slice(11) as typeof difficulty;
      return {success: true, result: 1};
    },
  });
  const run = (line: string) => executeCommand(state, parse(line));
  const failed = {success: false};
  for (const [line, result] of [["time set 30000"], ["time set 31000", 31000], ["time add 0", 31000], ["time of overworld add 24000", 55000], ["time resume"], ["time pause", 1], ["time pause"],
    ["execute in the_nether run time of overworld resume", 1], ["weather rain", -1], ["weather clear 5s", 100], ["difficulty", 1], ["difficulty easy"], ["difficulty hard", 0], ["difficulty", 3]] as const) {
    if (result === undefined) expect(run(line), line).toMatchObject(failed);
    else expect(run(line), line).toEqual({success: true, result});
  }
  // BE has one clock, and would change it from any dimension.
  native.length = 0;
  for (const line of ["execute in the_nether run time set 5", "execute in the_end run time pause", "time of the_end add 5"]) expect(run(line), line).toMatchObject(failed);
  expect(native).toEqual([]);
  // Before Java 26.3 a change to the same value succeeds, and before 26.1 the result is the time of day.
  const older = (version: string, line: string) => {
    const read = deserializeCommandIR(serializeCommandIR({grammarVersion: version, textFormat: "snbt", ir: parse(line)}));
    if (!read.ok) throw Error(read.diagnostic);
    return executeCommand(state, read.document.ir);
  };
  time = 31000; paused = true;
  expect(older("26.2", "time set 31000")).toEqual({success: true, result: 31000});
  expect(older("26.2", "time pause")).toEqual({success: true, result: 1});
  expect(older("1.21.11", "execute in the_nether run time set 31000")).toEqual({success: true, result: 7000});
});
