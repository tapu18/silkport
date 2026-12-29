import { beforeEach, expect, it, vi } from "vitest";

const players = vi.hoisted(() => [] as {name: string; onScreenDisplay: {setActionBar(text: unknown): void}}[]);
vi.mock("@minecraft/server", () => ({world: {getAllPlayers: () => players}}));
import { RuntimeState, type ExecutionHost, type RuntimeEntity } from "@je2be/core/host";
import { CommandParser, defaultExecutionContext, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { BossbarDisplay, noteActionBar, shownActionBar, yieldActionBar } from "./bossbars.ts";

const text = (value: string) => ({type: "string" as const, value});
let sent: [string, string][];
beforeEach(() => {
  sent = [];
  players.splice(0, players.length, ...["Alice", "Bob"].map(name => ({name, onScreenDisplay: {
    setActionBar: (message: unknown) => {
      const {rawtext} = message as {rawtext: {text: string}[]};
      // BDS throws for an empty list.
      if (!rawtext.length) throw Error("Failed to resolve raw message");
      sent.push([name, rawtext.map(part => part.text).join("")]);
    },
  }})));
});
const take = () => sent.splice(0);

it("shows visible bars to their players, refreshes them and clears them once", () => {
  const {bossbars} = new RuntimeState(), display = new BossbarDisplay(), state = {bossbars} as RuntimeState;
  const tick = (count = 1) => { for (let i = 0; i < count; i++) display.tick(state); };
  tick();
  expect(take()).toEqual([]);
  bossbars.add("a:b", text("Boss"));
  bossbars.update("a:b", bossbars.get("a:b")!, {value: 5, max: 10, color: "red", style: "notched_6", players: new Set(["Alice"])});
  tick();
  expect(take()).toEqual([["Alice", "Boss§r\n§c███§8███§r"]]);
  tick(19);
  expect(take()).toEqual([]);
  tick();
  expect(take()).toHaveLength(1);

  bossbars.add("a:c", text("Second"));
  bossbars.update("a:c", bossbars.get("a:c")!, {value: 500, players: new Set(["Alice", "Bob"])});
  tick();
  const full = `Second§r\n§f${"█".repeat(20)}§8§r`;
  expect(take()).toEqual([["Alice", `Boss§r\n§c███§8███§r\n${full}`], ["Bob", full]]);

  bossbars.update("a:b", bossbars.get("a:b")!, {visible: false});
  bossbars.remove("a:c");
  tick(30);
  expect(take()).toEqual([["Alice", ""], ["Bob", ""]]);
});

it("leaves a converted command's action bar alone for a while", () => {
  const state = new RuntimeState(), display = new BossbarDisplay();
  state.bossbars.add("a:b", text("Boss"));
  state.bossbars.update("a:b", state.bossbars.get("a:b")!, {max: 0, players: new Set(["Bob"])});
  yieldActionBar('title @a title {"rawtext":[]}');
  display.tick(state);
  // A store can write a maximum of 0.
  expect(take()).toEqual([["Bob", `Boss§r\n§f§8${"█".repeat(20)}§r`]]);
  yieldActionBar('titleraw @a actionbar {"rawtext":[{"text":"map"}]}');
  for (let i = 0; i < 60; i++) display.tick(state);
  expect(take()).toEqual([]);
  display.tick(state);
  expect(take()).toHaveLength(1);
});

it("keeps running when BE refuses a text, with one warning", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const state = new RuntimeState(), display = new BossbarDisplay();
  state.bossbars.add("a:b", text("Boss"));
  state.bossbars.update("a:b", state.bossbars.get("a:b")!, {players: new Set(["Alice", "Bob"])});
  players[0]!.onScreenDisplay.setActionBar = () => { throw Error("refused"); };
  for (let i = 0; i < 21; i++) display.tick(state);
  expect(take().map(([name]) => name)).toEqual(["Bob", "Bob"]);
  expect(warn.mock.calls).toEqual([["[je2be] bossbar display failed: Error: refused"]]);
  warn.mockRestore();
});

const withBar = (player = "Alice") => {
  const state = new RuntimeState(), display = new BossbarDisplay();
  state.bossbars.add("a:b", text("Boss"));
  const set = (change: object) => state.bossbars.update("a:b", state.bossbars.get("a:b")!, change);
  set({value: 5, max: 10, style: "notched_10", players: new Set([player])});
  return {state, set, tick: (count = 1) => { for (let i = 0; i < count; i++) display.tick(state); }};
};
const bar = (filled: number) => `Boss§r\n§f${"█".repeat(filled)}§8${"█".repeat(10 - filled)}§r`;
const note = (value: string, sent = false, player = "Alice") => noteActionBar([{player, text: value ? [{text: value}] : []}], sent);

it("shows a converted command's text below the bars, also when it comes every tick (#1847)", () => {
  const {set, tick} = withBar();
  for (let value = 5; value > 2; value--) {
    set({value});
    note("hint");
    tick();
  }
  expect(take()).toEqual([5, 4, 3].map(value => ["Alice", `${bar(value)}\nhint`]));
  // The same text and bars are sent again only to keep them on the screen.
  for (let i = 0; i < 19; i++) { note("hint"); tick(); }
  expect(take()).toEqual([]);
  note("hint");
  tick();
  expect(take()).toHaveLength(1);
  note("");
  tick();
  expect(take()).toEqual([["Alice", bar(3)]]);
});

it("goes back to the bars when the text ends, after Java's 60 ticks", () => {
  const {tick} = withBar();
  note("hint");
  tick(60);
  expect(new Set(take().map(([, shown]) => shown))).toEqual(new Set([`${bar(5)}\nhint`]));
  tick();
  expect(take()).toEqual([["Alice", bar(5)]]);
});

it("goes back to the text when the bars go, and clears it when it ends", () => {
  const {set, tick} = withBar();
  // Bedrock's own command showed the text before the bar came.
  note("hint", true);
  tick(10);
  set({visible: false});
  tick(50);
  const shown = take().map(([, shown]) => shown);
  expect(shown).toEqual([`${bar(5)}\nhint`, "hint", "hint", "hint"]);
  tick(30);
  expect(take()).toEqual([["Alice", ""]]);
});

it("leaves a text that Bedrock's own command showed to a player without bars", () => {
  const {tick} = withBar();
  note("hint", true, "Bob");
  tick(100);
  expect(take().filter(([name]) => name === "Bob")).toEqual([]);
});

const component: CommandTreeNode = {type: "argument", parser: "minecraft:component", executable: true};
const parser = new CommandParser({type: "root", children: {title: {type: "literal", children: {
  targets: {type: "argument", parser: "minecraft:entity", properties: {type: "players", amount: "multiple"}, children: Object.fromEntries(["title", "actionbar"].map(name => [name, {type: "literal", children: {title: component}}]))},
}}}}, {textFormat: "snbt"});
const parse = (source: string) => {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(parsed.error.message);
  return toCommandIR(source, parsed.nodes);
};

it("resolves who reads a title's text and what it says when it runs", () => {
  const {state, set} = withBar();
  const entities: RuntimeEntity[] = players.map(({name}) => ({id: name, name, type: "minecraft:player", tags: [], eyeHeight: 1.62, position: [0, 0, 0], rotation: [0, 0], dimension: "minecraft:overworld"}));
  state.host = {entities: () => entities} as unknown as ExecutionHost;
  state.scores.addObjective("t");
  state.scores.set("Alice", "t", 7);
  const shown = (source: string) => shownActionBar(parse(source).command!, defaultExecutionContext(), state).actionBar;
  expect(shown('title @a actionbar [{"score":{"name":"*","objective":"t"}}," s"]')).toEqual({withBars: true, texts: [{player: "Alice", text: [{text: "7 s"}]}, {player: "Bob", text: [{text: " s"}]}]});
  expect(shown('title Bob actionbar {"text":"","color":"red"}')).toEqual({withBars: false, texts: [{player: "Bob", text: []}]});
  expect(shown('title @a title "x"')).toBeUndefined();
  set({visible: false});
  expect(shown('title Alice actionbar "x"')).toMatchObject({withBars: false});
  state.bossbars.remove("a:b");
  expect(shown('title Alice actionbar "x"')).toBeUndefined();
});
