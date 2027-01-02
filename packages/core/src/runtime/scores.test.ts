import { expect, it } from "vitest";
import { killCounts } from "./kill-criteria.ts";
import { criterionLoss, eventCriterion, isSupportedCriterion, Scoreboard, stateCriteria } from "./scores.ts";

it("変わったキーと、取り出した時点の値だけを watch に記録する (#770, #1365)", () => {
  const scores = new Scoreboard();
  const watch = scores.watch(), late = scores.watch();
  const take = (from = watch) => { const changes = from.take(); return changes && {labels: [...changes.labels], scores: [...changes.scores].map(([id, holders]) => [id, [...holders]]), slots: [...changes.slots]}; };
  const only = (changes: Partial<NonNullable<ReturnType<typeof take>>>) => ({labels: [], scores: [], slots: [], ...changes});
  expect(take()).toBeUndefined();
  scores.addObjective("a"); expect(take()).toEqual(only({labels: [["a", undefined]]}));
  scores.addObjective("a"); scores.set("x", "missing", 1); scores.reset("x"); scores.removeObjective("missing"); expect(take()).toBeUndefined();
  scores.set("x", "a", 1); scores.change("x", "a", 2); expect(take()).toEqual(only({scores: [["a", [["x", undefined]]]]}));
  scores.set("x", "a", 3); scores.get("x", "a"); expect(take()).toBeUndefined();
  scores.operation("x", "a", "><", "y", "a"); expect(take()).toEqual(only({scores: [["a", [["y", undefined], ["x", 3]]]]}));
  scores.removeScore("x", "a"); expect(take()).toEqual(only({scores: [["a", [["x", 0]]]]}));
  scores.setDisplaySlot("sidebar", "a"); expect(take()).toEqual(only({slots: [["sidebar", undefined]]}));
  scores.setDisplayName("a", "A"); scores.setDisplayName("a", "B"); expect(take()).toEqual(only({labels: [["a", "a"]]}));
  scores.removeObjective("a"); expect(take()).toEqual({labels: [["a", "B"]], scores: [["a", [["y", 3]]]], slots: [["sidebar", "a"]]});
  // Another watch keeps its own changes, from before all of the above.
  expect(take(late)).toEqual({labels: [["a", undefined]], scores: [["a", [["x", undefined], ["y", undefined]]]], slots: [["sidebar", undefined]]});
  watch.stop(); scores.addObjective("b"); expect(take()).toBeUndefined();
});

it("どれかの objective にスコアを持つ保持者だけを * の対象にする (#1060)", () => {
  const scores = new Scoreboard();
  expect(scores.trackedHolders()).toEqual([]);
  scores.addObjective("a"); scores.addObjective("b");
  scores.set("x", "a", 1); scores.set("y", "b", 2); scores.set("x", "b", 3);
  expect(scores.trackedHolders().sort()).toEqual(["x", "y"]);
  scores.reset("x", "a"); expect(scores.trackedHolders().sort()).toEqual(["x", "y"]);
  scores.reset("x", "b"); expect(scores.trackedHolders()).toEqual(["y"]);
  scores.removeObjective("b"); expect(scores.trackedHolders()).toEqual([]);
});

it("変更した objective だけに印を付ける (#573)", () => {
  const scores = new Scoreboard();
  const take = () => [...scores.takeChanged()].sort();
  scores.addObjective("a"); scores.addObjective("b", "trigger");
  expect(take()).toEqual(["a", "b"]);
  scores.set("x", "a", 1);
  expect(take()).toEqual(["a"]);
  scores.set("x", "a", 1); scores.get("x", "b");
  expect(take()).toEqual([]);
  scores.setDisplaySlot("sidebar", "a"); expect(take()).toEqual(["a"]);
  scores.setDisplaySlot("sidebar", "b"); expect(take()).toEqual(["a", "b"]);
  expect(scores.setTriggerEnabled("x", "b", true)).toBe(true); expect(take()).toEqual(["b"]);
  expect(scores.setTriggerEnabled("x", "b", true)).toBe(false); expect(take()).toEqual([]);
  expect(scores.setTriggerEnabled("x", "a", true)).toBe(false);
  scores.setPlayerName("x", "a", "X"); expect(take()).toEqual(["a"]);
  scores.reset("x"); expect(take()).toEqual(["a", "b"]);
  scores.set("y", "b", 2); take();
  expect(scores.removeScore("y", "b")).toBe(true); expect(take()).toEqual(["b"]);
  scores.removeObjective("a"); expect(take()).toEqual(["a"]);
});

it("tracks a holder for as long as a reset would remove something (#1162)", () => {
  const scores = new Scoreboard();
  scores.addObjective("a"); scores.addObjective("t", "trigger");
  expect(scores.tracks("x")).toBe(false);
  for (const add of [() => scores.set("x", "a", 0), () => scores.setTriggerEnabled("x", "t", true), () => scores.setPlayerName("x", "a", "X")]) {
    add();
    expect(scores.tracks("x")).toBe(true);
    scores.reset("x");
    expect(scores.tracks("x")).toBe(false);
  }
});

it("keeps commands from writing the criteria that show a player's state, as Java does (#2052)", () => {
  const scores = new Scoreboard(), watched: number[] = [];
  scores.watchPlayers = () => { watched.push(scores.readOnly.size); };
  for (const criterion of stateCriteria) expect(isSupportedCriterion(criterion)).toBe(true);
  for (const criterion of ["air", "xp", "minecraft.health"]) expect(isSupportedCriterion(criterion)).toBe(false);
  scores.addObjective("d"); scores.addObjective("hp", "health"); scores.addObjective("food", "food");
  expect(watched).toEqual([0]);
  scores.set("x", "hp", 20); scores.set("x", "d", 7);
  expect(scores.assign("x", "hp", 5)).toBe(false);
  expect(scores.change("x", "hp", 1)).toBeUndefined();
  expect(scores.operation("x", "hp", "=", "x", "d")).toBeUndefined();
  expect(scores.store("x", "hp", 5)).toBe(false);
  expect(scores.get("x", "hp")).toBe(20);
  expect(scores.assign("y", "hp", 5)).toBe(false); expect(scores.get("y", "hp")).toBeUndefined();
  // Storing and reading create an unset score, and a swap writes its own target before it fails.
  expect(scores.store("y", "hp", 5)).toBe(false); expect(scores.get("y", "hp")).toBe(0);
  expect(scores.operation("z", "d", "=", "z", "hp")).toBe(0); expect(scores.get("z", "hp")).toBe(0);
  expect(scores.operation("x", "d", "><", "x", "hp")).toBeUndefined();
  expect([scores.get("x", "d"), scores.get("x", "hp")]).toEqual([20, 20]);
  expect(scores.reset("x", "hp")).toBe(1);
  scores.removeObjective("hp"); expect([...scores.readOnly]).toEqual(["food"]);
  scores.removeObjective("food"); scores.addObjective("hp");
  expect(scores.assign("x", "hp", 5)).toBe(true);
});

it("crafted の表記をそろえ、BE で別のアイテムと区別できないものと古い名前は未対応にする (#2181)", () => {
  expect(eventCriterion("crafted:stick")).toBe("minecraft.crafted:minecraft.stick");
  expect(["minecraft.crafted:minecraft.arrow", "crafted:hopper_minecart", "crafted:shield"].map(isSupportedCriterion)).toEqual([true, true, true]);
  expect(["crafted:red_bed", "crafted:spectral_arrow", "crafted:scute"].map(name => [isSupportedCriterion(name), criterionLoss(name)])).toEqual([[false, "shared"], [false, "shared"], [false, "renamed"]]);
});

it("倒した数の基準の表記をそろえ、BE に相手がいない種類と所属の色の基準は未対応にする (#2053)", () => {
  for (const name of ["totalKillCount", "playerKillCount", "minecraft.custom:minecraft.mob_kills"]) expect(eventCriterion(name)).toBe(name);
  expect(eventCriterion("custom:player_kills")).toBe("minecraft.custom:minecraft.player_kills");
  expect(eventCriterion("killed:zombified_piglin")).toBe("minecraft.killed:minecraft.zombified_piglin");
  expect(eventCriterion("minecraft.killed_by:minecraft.creeper")).toBe("minecraft.killed_by:minecraft.creeper");
  // Java never counts these.
  expect(["killed:oak_boat", "killed:cushion", "killed:armor_stand"].map(isSupportedCriterion)).toEqual([true, true, true]);
  expect(["killed:giant", "killed_by:illusioner", "killed:mannequin", "killed:no_such_mob", "teamkill.red", "killedByTeam.red"].map(isSupportedCriterion)).toEqual([false, false, false, false, false, false]);
});

it("とどめと手柄を分けて、Java と同じ基準に加える (#2053)", () => {
  const player = "minecraft:player", mob = ["totalKillCount", "minecraft.custom:minecraft.mob_kills"];
  expect(killCounts({victim: "minecraft:cow", killer: "A", credit: {type: player, player: "A"}})).toEqual([["A", mob], ["A", ["minecraft.killed:minecraft.cow"]]]);
  expect(killCounts({victim: "minecraft:cow", credit: {type: player, player: "A"}})).toEqual([["A", mob]]);
  expect(killCounts({victim: player, victimPlayer: "B", killer: "A", credit: {type: player, player: "A"}})).toEqual([
    ["A", ["totalKillCount", "playerKillCount", "minecraft.custom:minecraft.player_kills"]], ["B", ["minecraft.killed_by:minecraft.player"]]]);
  expect(killCounts({victim: player, victimPlayer: "B", killer: "B", credit: {type: player, player: "B"}})).toEqual([["B", ["minecraft.killed_by:minecraft.player"]]]);
  expect(killCounts({victim: player, victimPlayer: "B", credit: {type: "minecraft:zombie"}})).toEqual([["B", ["minecraft.killed_by:minecraft.zombie"]]]);
  expect(killCounts({victim: "minecraft:armor_stand", killer: "A", credit: {type: player, player: "A"}})).toEqual([]);
  expect(killCounts({victim: "minecraft:cow"})).toEqual([]);
});
