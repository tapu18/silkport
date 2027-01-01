import { describe, expect, it } from "vitest";
import { scoreboardView, type NbtTag } from "@je2be/core/host";
import { RuntimeState } from "../../core/src/runtime/command.ts";
import { commitState, reclaimState, restoreOrInitialize, restoreState, splitUtf8, type Properties } from "./persistence.ts";

class Fake implements Properties {
  values = new Map<string, string>();
  fail = false;
  get(key: string) { return this.values.get(key); }
  set(key: string, value?: string) {
    if (this.fail && key === "je2be:state:commit") throw Error("capacity");
    if (value === undefined) this.values.delete(key); else this.values.set(key, value);
  }
}
function sample() {
  const state = new RuntimeState(); state.scores.addObjective("points"); state.scores.set("alice", "points", -42);
  state.storage.values.set("test:data", {type: "compound", value: new Map([["text", {type: "string", value: "🌍".repeat(12000)}]])});
  return state;
}
describe("committed runtime state", () => {
  it("round trips scores and large typed storage in UTF-8 bounded chunks", () => {
    const fake = new Fake(), state = sample(); commitState(fake, state);
    expect(restoreState(fake)).toEqual(state);
    const chunks = [...fake.values].filter(([k]) => k !== "je2be:state:commit");
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every(([, value]) => Buffer.byteLength(value) <= 32767)).toBe(true);
    expect(splitUtf8("🌍".repeat(10000)).length).toBe(2);
  });
  it("round trips boss bars, rewrites only changed ones and drops removed ones (#949)", () => {
    const fake = new Fake(), state = sample(), {bossbars} = state;
    const name: NbtTag = {type: "compound", value: new Map([["text", {type: "string", value: "x"}], ["color", {type: "string", value: "red"}]])};
    bossbars.add("m2:a", name);
    bossbars.update("m2:a", bossbars.get("m2:a")!, {value: 150, max: -5, visible: false, color: "blue", style: "notched_20", players: new Set(["Probe", "Left"])});
    bossbars.add("m2:b", {type: "string", value: "b"});
    commitState(fake, state);
    expect(restoreState(fake)?.bossbars.bars).toEqual(bossbars.bars);

    const stored = new Map(fake.values);
    commitState(fake, state);
    expect(fake.values).toEqual(stored);
    bossbars.update("m2:b", bossbars.get("m2:b")!, {value: 3});
    bossbars.remove("m2:a");
    commitState(fake, state);
    expect([...restoreState(fake)!.bossbars.bars]).toEqual([["m2:b", expect.objectContaining({value: 3, max: 100, visible: true})]]);
  });
  it("saves teams as one unit once there was one, also without any left (#1976)", () => {
    const fake = new Fake(), state = sample(), {teams} = state.scores;
    commitState(fake, state);
    expect(restoreState(fake)!.scores.teams.known).toBe(false);
    teams.add("red");
    teams.join("alice", "red");
    commitState(fake, state);
    expect(restoreState(fake)!.scores.teams.snapshot()).toEqual([["red", ["alice"]]]);
    const stored = new Map(fake.values);
    teams.join("alice", "red");
    commitState(fake, state);
    expect(fake.values).toEqual(stored);
    teams.remove("red");
    commitState(fake, state);
    const {teams: restored} = restoreState(fake)!.scores;
    expect([restored.known, restored.snapshot()]).toEqual([true, []]);
  });
  it("restores infinite values, and one that cannot be saved does not stop the rest (#1951)", () => {
    const fake = new Fake(), state = sample(), warned: string[] = [];
    const commit = () => commitState(fake, state, undefined, message => warned.push(message));
    const infinite: NbtTag = {type: "compound", value: new Map([["f", {type: "float", value: Infinity}], ["d", {type: "double", value: -Infinity}]])};
    state.storage.values.set("test:inf", infinite);
    commit();
    expect([restoreState(fake), warned]).toEqual([state, []]);

    state.storage.values.set("test:odd", {type: "compound", value: new Map<string, NbtTag>([["bad", {type: "int", value: NaN}], ["near", {type: "int", value: 7}]])});
    state.scores.set("alice", "points", 5);
    commit();
    const restored = restoreState(fake)!;
    expect(restored.scores.get("alice", "points")).toBe(5);
    expect(restored.storage.values.get("test:odd")).toEqual({type: "compound", value: new Map([["near", {type: "int", value: 7}]])});
    expect(restored.storage.values.get("test:inf")).toEqual(infinite);
    expect(warned).toEqual([expect.stringContaining("storage:test:odd bad: ")]);
    commit();
    expect(warned).toHaveLength(1);
  });
  it("ignores an uncommitted partial generation", () => {
    const fake = new Fake(), state = sample(); commitState(fake, state);
    state.scores.set("alice", "points", 5); fake.fail = true;
    expect(() => commitState(fake, state)).toThrow("capacity");
    expect(restoreState(fake)?.scores.get("alice", "points")).toBe(-42);
  });
  it("commits the schedule clock and ordered callbacks with scores and storage", () => {
    const fake = new Fake(), state = sample();
    const previous = {tick: 4, entries: [{id: "test:z", tag: true, dueTick: 5}, {id: "test:a", tag: false, dueTick: 5}]};
    state.schedule.restore(previous);
    commitState(fake, state);
    expect(restoreState(fake)?.schedule.snapshot()).toEqual(previous);

    expect([...state.schedule.advanceTick()]).toEqual([{id: "test:z", tag: true}, {id: "test:a", tag: false}]);
    state.scores.set("alice", "points", 5);
    fake.fail = true;
    expect(() => commitState(fake, state)).toThrow("capacity");
    expect(restoreState(fake)?.schedule.snapshot()).toEqual(previous);
    expect(restoreState(fake)?.scores.get("alice", "points")).toBe(-42);

    fake.fail = false;
    commitState(fake, state);
    expect(restoreState(fake)).toEqual(state);
    expect(restoreState(fake)?.schedule.snapshot()).toEqual({tick: 5, entries: []});
  });
  it("commits initial state once without overwriting a committed generation", () => {
    const fake = new Fake(); expect(restoreOrInitialize(fake, sample)).toEqual(sample());
    expect(restoreOrInitialize(fake, () => { throw Error("initial values used"); })).toEqual(sample());
  });
});

it("reads a legacy inline index and migrates on the next changed commit", () => {
  const fake = new Fake();
  fake.values.set("je2be:state:commit", JSON.stringify({version: 1, generation: 1, entries: [
    {kind: "score", id: "points", generation: 1, slot: 0, chunks: 1},
  ]}));
  fake.values.set("je2be:state:1:0:0", '[["alice",-42]]');
  const state = restoreState(fake)!;
  expect(state.scores.get("alice", "points")).toBe(-42);
  state.scores.set("alice", "points", 5);
  commitState(fake, state);
  expect(JSON.parse(fake.get("je2be:state:commit")!)).toEqual({version: 2, generation: 2, chunks: 1});
  expect(restoreState(fake)).toEqual(state);
});

it("keeps the previous 600-objective commit when index writes or the marker fail", () => {
  const fake = new Fake(), state = new RuntimeState();
  for (let i = 0; i < 600; i++) state.scores.addObjective(`o${i}`);
  commitState(fake, state);
  const before = new Map(fake.values);
  expect(JSON.parse(fake.get("je2be:state:commit")!).chunks).toBeGreaterThan(1);
  expect([...fake.values.values()].every(v => Buffer.byteLength(v) <= 32767)).toBe(true);
  const set = fake.set.bind(fake);
  state.scores.set("alice", "o0", 7);
  for (const failedKey of ["je2be:state:index:2:1", "je2be:state:commit"]) {
    fake.set = (key, value) => {
      if (key === failedKey) throw Error("capacity");
      set(key, value);
    };
    expect(() => commitState(fake, state)).toThrow("capacity");
    expect(fake.get("je2be:state:commit")).toBe(before.get("je2be:state:commit"));
    expect(restoreState(fake)?.scores.get("alice", "o0")).toBeUndefined();
  }
  fake.set = set;
  commitState(fake, state);
  expect(restoreState(fake)).toEqual(state);
  expect([...fake.values.keys()].some(k => k.startsWith("je2be:state:index:1:"))).toBe(false);
});

describe("reclaiming uncommitted chunks (#393)", () => {
  /** A commit stopped at its marker, then a smaller one of the same generation: the extra chunks stay. */
  function interrupted() {
    const fake = new Fake(), state = sample();
    state.scores.addObjective("kept"); state.scores.set("alice", "kept", 1);
    commitState(fake, state);
    const text = (value: string): NbtTag => ({type: "compound", value: new Map([["text", {type: "string", value}]])});
    state.storage.values.set("test:data", text("x".repeat(200_000)));
    fake.fail = true;
    expect(() => commitState(fake, state)).toThrow("capacity");
    fake.fail = false;
    state.storage.values.set("test:data", text("short"));
    commitState(fake, state);
    // The clock and unrelated properties are not chunks.
    expect([...state.schedule.advanceTick()]).toEqual([]);
    commitState(fake, state);
    expect(fake.values.has("je2be:state:clock")).toBe(true);
    fake.values.set("je2be:initialized", "x");
    const clean = new Map(fake.values);
    for (const key of clean.keys()) if (/^je2be:state:2:\d+:[1-9]/.test(key)) clean.delete(key);
    expect(fake.values.size - clean.size).toBe(6);
    return {fake, state, clean};
  }
  it("deletes only the chunks the marker does not reach, also those of an index", () => {
    const {fake, state, clean} = interrupted();
    fake.values.set("je2be:state:index:2:1", "]");
    fake.values.set("je2be:state:index:3:0", "{broken");
    expect(reclaimState(fake, [...fake.values.keys()])).toBe(8);
    expect(fake.values).toEqual(clean);
    // Units of an older generation that the index still uses stay.
    expect([...clean.keys()].some(key => /^je2be:state:1:/.test(key))).toBe(true);
    expect(restoreState(fake)).toEqual(state);
    expect(reclaimState(fake, [...fake.values.keys()])).toBe(0);
  });
  it("keeps the committed generation when a deletion fails at any point", () => {
    for (let allowed = 0; allowed < 6; allowed++) {
      const {fake, state, clean} = interrupted(), set = fake.set.bind(fake);
      let left = allowed;
      fake.set = (key, value) => { if (left-- === 0) throw Error("refused"); set(key, value); };
      expect(() => reclaimState(fake, [...fake.values.keys()])).toThrow("refused");
      expect(fake.values.size - clean.size).toBe(6 - allowed);
      expect(restoreState(fake)).toEqual(state);
      fake.set = set;
      reclaimState(fake, [...fake.values.keys()]);
      expect(fake.values).toEqual(clean);
    }
  });
  it("does nothing without a commit", () => {
    const fake = new Fake(); fake.values.set("je2be:state:1:0:0", "x");
    expect(reclaimState(fake, [...fake.values.keys()])).toBe(0);
    expect(fake.values.size).toBe(1);
  });
});

it("rejects missing index fragments and mismatched index generations", () => {
  const fake = new Fake(); commitState(fake, sample());
  const key = "je2be:state:index:1:0", original = fake.get(key)!;
  fake.set(key, undefined);
  expect(() => restoreState(fake)).toThrow("missing state index chunk 1/0");
  fake.set(key, original.replace('"generation":1', '"generation":2'));
  expect(() => restoreState(fake)).toThrow("state index generation mismatch");
});

it("commits display metadata with scores and trigger flags and preserves the last generation after failure (#386)", () => {
  const fake = new Fake(), state = new RuntimeState();
  state.scores.addObjective("shown", "trigger", "Initial");
  state.scores.set("Alice", "shown", 17);
  state.scores.setTriggerEnabled("Alice", "shown", true);
  state.scores.setPlayerName("Alice", "shown", "Alias");
  state.scores.setDisplaySlot("sidebar", "shown");
  commitState(fake, state);
  expect(scoreboardView(restoreState(fake)!.scores)).toEqual(scoreboardView(state.scores));
  state.scores.setDisplayName("shown", "Changed"); fake.fail = true;
  expect(() => commitState(fake, state)).toThrow("capacity");
  expect(restoreState(fake)?.scores.displayNames.get("shown")).toBe("Initial");
  fake.fail = false; commitState(fake, state);
  expect(scoreboardView(restoreState(fake)!.scores)).toEqual(scoreboardView(state.scores));
  state.scores.removeObjective("shown"); commitState(fake, state);
  expect(restoreState(fake)?.scores.displaySlots.size).toBe(0);
});
