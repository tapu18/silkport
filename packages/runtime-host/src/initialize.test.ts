import { beforeEach, describe, expect, it, vi } from "vitest";
import { bossbarNbt, scoreboardView } from "@je2be/core/host";

const fake = vi.hoisted(() => ({
  properties: new Map<string, unknown>(),
  failKey: undefined as string | undefined,
  setScore: vi.fn(),
  addObjective: vi.fn(),
  getObjective: vi.fn(),
  restore: vi.fn(),
  loadedAreas: new Set<string>(),
  busy: 0,
  createArea: vi.fn(async (id: string) => { fake.loadedAreas.add(id); }),
  waitTicks: vi.fn(),
  entities: [] as unknown[],
  load: [] as ((event: {entity: unknown}) => void)[],
}));
vi.mock("@minecraft/server", () => ({
  system: {waitTicks: fake.waitTicks},
  DisplaySlotId: {Sidebar: "Sidebar", List: "List", BelowName: "BelowName"}, world: {
  getDynamicProperty: (key: string) => fake.properties.get(key),
  getDynamicPropertyIds: () => [...fake.properties.keys()],
  setDynamicProperty: (key: string, value: unknown) => {
    if (key === fake.failKey) throw Error("refused");
    if (value === undefined) fake.properties.delete(key); else fake.properties.set(key, value);
  },
  scoreboard: { getObjectiveAtDisplaySlot: () => undefined, clearObjectiveAtDisplaySlot: () => undefined, setObjectiveAtDisplaySlot: () => undefined, getObjective: fake.getObjective, addObjective: fake.addObjective },
  tickingAreaManager: {hasTickingArea: (id: string) => fake.loadedAreas.has(id), maxChunkCount: 300, get chunkCount() { return fake.busy; }},
  getDimension: (id: string) => ({id, getEntities: () => id === "overworld" ? fake.entities : []}),
  afterEvents: {entityLoad: {subscribe: (run: (event: {entity: unknown}) => void) => { fake.load.push(run); }}},
  getPlayers: () => [],
  getEntity: () => undefined,
} }));
vi.mock("./ticking-area.ts", () => ({ loadTickingArea: fake.createArea, forgetReleasedAreas: () => {} }));
vi.mock("./restore.ts", () => ({ restoreEntities: fake.restore }));
import { serializeStorage } from "../../core/src/command/ir-codec.ts";
import { commitState, restoreState } from "./persistence.ts";
import type { TeamKeeper } from "./restore.ts";
import { initialTeams } from "./teams.ts";
import { initialize, INIT_PROPERTY } from "./initialize.ts";

const properties = {get: (key: string) => fake.properties.get(key), set: (key: string, value?: string) => { if (value === undefined) fake.properties.delete(key); else fake.properties.set(key, value); }};

beforeEach(() => {
  fake.entities = [];
  fake.load = [];
  fake.properties.clear();
  fake.failKey = undefined;
  fake.loadedAreas.clear();
  fake.busy = 0;
  vi.clearAllMocks();
  fake.getObjective.mockReturnValue(undefined);
  fake.addObjective.mockReturnValue({ setScore: fake.setScore });
  fake.restore.mockResolvedValue({failures: 0, pending: 0, missing: 0, loaded: 0, elapsedMs: 0});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("initialize", () => {
  it("deletes uncommitted chunks after restoring, and starts even when that fails (#393)", async () => {
    await initialize([["points", [["#player", -3]]]], []);
    const committed = new Map(fake.properties), orphan = "je2be:state:9:0:0";
    fake.properties.set(orphan, "{broken");
    fake.failKey = orphan;
    const state = await initialize([["points", []]], []);
    expect(state.scores.get("#player", "points")).toBe(-3);
    expect(console.warn).toHaveBeenCalledWith("[je2be] uncommitted state chunks were not deleted: Error: refused");
    expect(fake.properties.has(orphan)).toBe(true);

    fake.failKey = undefined;
    await initialize([["points", []]], []);
    expect(fake.properties).toEqual(committed);
  });
  it("スコアとエンティティを復元し、完了後は再実行しない", async () => {
    await initialize([["points", [["#player", -3]]]], []);
    expect(fake.addObjective).toHaveBeenCalledWith("points", "points");
    expect(fake.setScore).toHaveBeenCalledWith("#player", -3);
    expect(fake.restore).toHaveBeenCalledWith([], expect.anything());
    expect(fake.properties.get(INIT_PROPERTY)).toBe(true);
    await initialize([["points", [["#player", -3]]]], []);
    expect(fake.restore).toHaveBeenCalledTimes(1);
  });
  it("初期 storage を取り込み、次回は確定した値を使う", async () => {
    const value = {type: "compound" as const, value: new Map([["name", {type: "string" as const, value: "initial"}]])};
    const first = await initialize([["points", [["alice", 3]]]], [], [{id: "test:data", chunks: [serializeStorage(value)]}]);
    expect(first.storage.get("test:data")).toEqual(value);
    const restored = await initialize([["points", [["alice", 99]]]], [], []);
    expect(restored.scores.get("alice", "points")).toBe(3);
    expect(restored.storage.get("test:data")).toEqual(value);
  });
  it("初期ボスバーを取り込み、次回は確定した値を使う（#657）", async () => {
    const bar = {name: {type: "string" as const, value: "Boss"}, value: 7, max: 40, visible: false, color: "purple" as const, style: "notched_12" as const, players: new Set<string>()};
    const saved: [string, string][] = [["a:b", serializeStorage(bossbarNbt(bar))]];
    const first = await initialize([], [], [], [], saved);
    expect([...first.bossbars.bars]).toEqual([["a:b", bar]]);
    first.bossbars.update("a:b", first.bossbars.get("a:b")!, {value: 8});
    commitState({get: key => fake.properties.get(key), set: (key, value) => { if (value === undefined) fake.properties.delete(key); else fake.properties.set(key, value); }}, first);
    const restored = await initialize([], [], [], [], saved);
    expect([...restored.bossbars.bars]).toEqual([["a:b", {...bar, value: 8}]]);
  });
  it("初期のチームを取り込み、置いたエンティティの所属を待つ前に保存し、次回は確定した値を使う（#1976）", async () => {
    const teams = initialTeams({teams: ["empty", "red"], teamMembers: [["Alice", "red"]], entities: [{team: "blue"}] as never});
    let saved: unknown;
    fake.restore.mockImplementationOnce(async (_entities, keeper: TeamKeeper) => {
      keeper.join({id: "7"} as never, "blue");
      keeper.save();
      saved = restoreState(properties)!.scores.teams.snapshot();
      return {failures: 0, pending: 0, missing: 0, loaded: 0, elapsedMs: 0};
    });
    const first = await initialize([], [], [], [], [], teams);
    expect(saved).toEqual([["blue", ["7"]], ["empty", []], ["red", ["Alice"]]]);
    first.scores.teams.remove("red");
    commitState(properties, first);
    const again = await initialize([], [], [], [], [], teams);
    expect(again.scores.teams.snapshot()).toEqual([["blue", ["7"]], ["empty", []]]);
    expect(fake.load).toEqual([]);
  });
  it("所属をエンティティの動的プロパティに持つ以前のワールドから引き継ぐ（#758、#1976）", async () => {
    const entity = (id: string, team?: string) => {
      const kept = new Map<string, unknown>(team === undefined ? [] : [["je2be:team", team]]);
      return {id, isValid: true, kept, getDynamicProperty: (key: string) => kept.get(key), setDynamicProperty: (key: string, value: unknown) => { if (value === undefined) kept.delete(key); else kept.set(key, value); }};
    };
    await initialize([], []);
    const loaded = entity("1", "red"), later = entity("2", "red"), gone = entity("3", "blue");
    fake.entities = [loaded, entity("4")];
    const teams = initialTeams({teamMembers: [["Alice", "red"]], entities: [{team: "red"}, {team: "blue"}] as never});
    const state = await initialize([], [], [], [], [], teams);
    expect(state.scores.teams.snapshot()).toEqual([["blue", []], ["red", ["1", "Alice"]]]);
    expect(loaded.kept.size).toBe(0);
    commitState(properties, state);
    // The others may load after a restart, and after their team is gone.
    fake.load = [];
    const next = await initialize([], [], [], [], [], teams);
    next.scores.teams.remove("blue");
    for (const entity of [later, gone]) for (const run of fake.load) run({entity});
    expect(next.scores.teams.snapshot()).toEqual([["red", ["1", "2", "Alice"]]]);
    expect([later.kept.size, gone.kept.size]).toEqual([0, 0]);
  });
  it("保存済みの schedule の予約を残りの tick で取り込み、次回は確定した予約を使う（#1830）", async () => {
    const saved: [string, number][] = [["a:z", 2], ["#a:tag", 2], ["a:z", 5]];
    const first = await initialize([], [], [], [], [], undefined, saved);
    expect(first.schedule.snapshot()).toEqual({tick: 0, entries: [{id: "a:z", tag: false, dueTick: 2}, {id: "a:tag", tag: true, dueTick: 2}, {id: "a:z", tag: false, dueTick: 5}]});
    expect([1, 2].map(() => [...first.schedule.advanceTick()].map(({id}) => id))).toEqual([[], ["a:z", "a:tag"]]);
    commitState({get: key => fake.properties.get(key), set: (key, value) => { if (value === undefined) fake.properties.delete(key); else fake.properties.set(key, value); }}, first);
    const restored = await initialize([], [], [], [], [], undefined, saved);
    expect(restored.schedule.snapshot()).toEqual({tick: 2, entries: [{id: "a:z", tag: false, dueTick: 5}]});
  });
  it("途中で失敗した場合は既存のスコアを再設定せず再開する", async () => {
    fake.restore.mockResolvedValueOnce({failures: 0, pending: 1, missing: 3, loaded: 0, elapsedMs: 0});
    const state = await initialize([["points", [["#player", 1]]]], []);
    expect(state.scores.get("#player", "points")).toBe(1);
    expect(fake.properties.get(INIT_PROPERTY)).toBeUndefined();
    const starting = "starting without 3 of 0 entities: 1 areas did not load";
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(starting));
    vi.mocked(console.warn).mockClear();
    await initialize([["points", [["#player", 1]]]], []);
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining("starting without"));
    expect(fake.setScore).toHaveBeenCalledTimes(2);
    expect(fake.properties.get(INIT_PROPERTY)).toBe(true);
  });
});

it("initializes display metadata with score and trigger state, then restores committed metadata (#386)", async () => {
  fake.addObjective.mockImplementationOnce((_id, displayName) => {
    const objective = {displayName, setScore: fake.setScore};
    fake.getObjective.mockReturnValue(objective);
    return objective;
  });
  const state = await initialize([["shown", [["Alice", 23]], "trigger", ["Alice"],
    {displayName: "Initial", slots: ["sidebar"], playerNames: [["Alice", "Alias"]]}]], []);
  expect(fake.addObjective).toHaveBeenCalledWith("shown", "Initial");
  expect(state.scores.displayNames.get("shown")).toBe("Initial");
  expect(state.scores.displaySlots.get("sidebar")).toBe("shown");
  expect(state.scores.playerNames.get("shown")?.get("Alice")).toBe("Alias");
  expect(scoreboardView((await initialize([], [])).scores)).toEqual(scoreboardView(state.scores));
});

describe("saved forceload areas", () => {
  const areas = [{dimension: "nether", min: {x: -2, z: 3}, max: {x: -1, z: 4}}];

  it("loads them before the entities, so that no chunk is released and loaded again (#1604)", async () => {
    fake.restore.mockImplementationOnce(async () => {
      expect(fake.createArea).toHaveBeenCalledExactlyOnceWith("je2be_saved_forceload_nether_-2_3_-1_4", {
        dimension: expect.objectContaining({id: "nether"}), from: {x: -32, y: 0, z: 48}, to: {x: -16, y: 0, z: 64},
      });
      return {failures: 0, pending: 0, missing: 0, loaded: 1, elapsedMs: 0};
    });
    await initialize([], [], [], areas);
    expect(fake.restore).toHaveBeenCalledTimes(1);
    expect(fake.createArea).toHaveBeenCalledTimes(1);
    expect(fake.waitTicks).not.toHaveBeenCalled();
  });

  it("loads those that would leave no room for the entities after them", async () => {
    fake.busy = 300 - 64 - 3;
    fake.restore.mockImplementationOnce(async () => {
      expect(fake.createArea).not.toHaveBeenCalled();
      return {failures: 0, pending: 0, missing: 0, loaded: 1, elapsedMs: 0};
    });
    await initialize([], [], [], areas);
    expect(fake.waitTicks).toHaveBeenCalledExactlyOnceWith(1);
    expect(fake.createArea).toHaveBeenCalledTimes(1);
  });

  it("recreates them at every world load, since BDS drops the areas of the Script API", async () => {
    await initialize([], [], [], areas);
    fake.loadedAreas.clear();
    await initialize([], [], [], areas);
    expect(fake.createArea).toHaveBeenCalledTimes(2);
    expect(fake.restore).toHaveBeenCalledTimes(1);
  });
});
