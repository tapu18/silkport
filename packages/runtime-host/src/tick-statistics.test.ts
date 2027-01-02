import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({players: [] as object[], listed: 0, tick: 1}));
vi.mock("@minecraft/server", () => ({
  DisplaySlotId: {}, ScoreboardIdentityType: {}, BlockPermutation: {}, GameMode: {}, EquipmentSlot: {}, DyeColor: {}, SignSide: {}, ItemStack: class {},
  system: {get currentTick() { return fake.tick; }, run: () => {}},
  world: {
    getPlayers: () => { fake.listed++; return fake.players; }, getAllPlayers: () => [], getEntity: () => undefined, structureManager: {get: () => undefined},
    scoreboard: {getObjectiveAtDisplaySlot: () => undefined, clearObjectiveAtDisplaySlot: () => undefined, getObjective: () => undefined},
  },
}));
import { TickStatistics } from "./tick-statistics.ts";
import { RuntimeSession } from "./host.ts";

const custom = <T extends string>(name: T) => `minecraft.custom:minecraft.${name}` as const;
/** A player who notes what is read of it. */
function player(state: Record<string, unknown>) {
  const reads = new Set<string>();
  const values: Record<string, unknown> = {id: "1", name: "Alice", isSneaking: false, isSleeping: false, isOnGround: true, isJumping: false, isInWater: false, location: {x: 0, y: 0, z: 0},
    getComponent: () => ({currentValue: 20}), dimension: {getBlock: () => ({typeId: "minecraft:bed"})}, ...state};
  return {values, reads, proxy: new Proxy(values, {get: (target, key: string) => { reads.add(key); return target[key]; }})};
}
beforeEach(() => { fake.players = []; fake.listed = 0; fake.tick = 1; });

it("reads nothing in a tick without an objective that needs it (#2183)", () => {
  const session = new RuntimeSession(), {scores} = session.state, alice = player({});
  fake.players = [alice.proxy];
  // Beginning a projection would read Bedrock's scoreboard.
  const begin = vi.spyOn(session as unknown as {beginRestricted(): void}, "beginRestricted").mockImplementation(() => {});
  const sync = vi.spyOn(session, "syncScores").mockImplementation(() => {});
  scores.addObjective("plain", "dummy");
  scores.addObjective("deaths", "deathCount");
  session.recordScoreTick();
  expect([fake.listed, alice.reads.size, begin.mock.calls.length, sync.mock.calls.length]).toEqual([0, 0, 0, 0]);
  scores.addObjective("world", custom("total_world_time"));
  session.recordScoreTick();
  expect([scores.get("Alice", "world"), fake.listed, [...alice.reads].sort(), sync.mock.calls.length]).toEqual([1, 1, ["id", "name"], 1]);
  // The same with nobody online.
  fake.players = [];
  session.recordScoreTick();
  expect([scores.get("Alice", "world"), sync.mock.calls.length]).toEqual([1, 1]);
  scores.removeObjective("world");
  session.recordScoreTick();
  expect(fake.listed).toBe(2);
});

it("reads only what the objectives of the world need", () => {
  const needs = {play_time: [], sneak_time: ["isSneaking"], time_since_death: ["getComponent"], time_since_rest: ["getComponent", "isSleeping"], sleep_in_bed: ["isSleeping"], jump: ["isOnGround", "location"]};
  for (const [name, read] of Object.entries(needs)) {
    const alice = player({});
    fake.players = [alice.proxy];
    new TickStatistics().read(new Set([custom(name as keyof typeof needs)]));
    expect([...alice.reads].filter(key => key !== "id" && key !== "name").sort(), name).toEqual(read);
  }
});

it("counts a jump or a sleep only when it saw the tick before", () => {
  const statistics = new TickStatistics(), alice = player({});
  fake.players = [alice.proxy];
  const read = (state: Record<string, unknown>, ticks = 1) => {
    Object.assign(alice.values, state);
    fake.tick += ticks;
    return Object.fromEntries([...statistics.read(new Set([custom("jump"), custom("sleep_in_bed"), custom("time_since_rest")]))[0]![1]].map(([name, change]) => [name.split(".").at(-1)!, change]));
  };
  const at = (y: number) => ({x: 0, y, z: 0}), rest = {time_since_rest: "add"};
  const up = {isOnGround: false, isJumping: true, location: at(0.42)}, down = {isOnGround: true, isJumping: false, isSleeping: false, location: at(0)};
  expect(read(up)).toEqual(rest);
  expect(read(down)).toEqual(rest);
  expect(read(up)).toEqual({...rest, jump: "add"});
  expect(read({location: at(0.75)})).toEqual(rest);
  for (const other of [{isJumping: false}, {isInWater: true}, {location: at(0.05)}, {location: at(-0.1)}]) {
    read({...down, isInWater: false});
    expect(read({...up, ...other}), JSON.stringify(other)).toEqual(rest);
  }
  read({...down, isInWater: false});
  expect(read(up, 2)).toEqual(rest);
  read(down);
  expect(read({isSleeping: true})).toEqual({time_since_rest: {set: 0}, sleep_in_bed: "add"});
  expect(read({})).toEqual({});
  read(down);
  // An objective added to a sleeping player's world: the sleep began before.
  expect(read({isSleeping: true}, 2)).toEqual({});
});

it("restarts the times at a death once, whether Bedrock reports it before or after the tick that finds it", () => {
  const session = new RuntimeSession(), {scores} = session.state;
  vi.spyOn(session as unknown as {beginRestricted(): void}, "beginRestricted").mockImplementation(() => {});
  vi.spyOn(session, "syncScores").mockImplementation(() => {});
  for (const name of ["time_since_death", "time_since_rest"] as const) scores.addObjective(name, custom(name));
  let health = 20;
  fake.players = [player({getComponent: () => ({currentValue: health})}).proxy];
  const report = () => session.queueScoreEvent("Alice", ["deathCount", custom("time_since_death"), custom("time_since_rest")]);
  const tick = () => {
    fake.tick++;
    session.recordQueuedScoreEvents();
    session.recordScoreTick();
    return [scores.get("Alice", "time_since_death"), scores.get("Alice", "time_since_rest")];
  };
  for (const early of [true, false]) {
    health = 20;
    tick();
    tick();
    health = 0;
    if (early) report();
    expect(tick()).toEqual([0, 1]);
    if (!early) report();
    expect([tick(), tick()]).toEqual([[0, 2], [0, 3]]);
  }
  // Respawned before the next tick, so only the report shows the death.
  health = 20;
  tick();
  report();
  expect(tick()).toEqual([1, 1]);
});
