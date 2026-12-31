import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import type { PlayerAction } from "../packages/bridge/src/probe-contract.ts";
import { describeAction, parseActions, readActions } from "./handoff-actions.ts";
import { markdown, passes, resolveRewrites, statusLines, verdict } from "./handoff-worlds.ts";

type Measured = Parameters<typeof passes>[0];
const run: Measured["bedrock"] = {
  loaded: true, packStarted: true, loadCompleted: true, observationCompleted: true, ticks: 600, contentErrors: 0,
  errors: { startup: {}, load: {}, tick: {} }, failedLines: { startup: {}, load: {}, tick: {} }, tickTag: true, repeatObserved: false,
  failedLineCount: { load: 0, tick: 0 },
};
const world = (byCode: Record<string, number>): Measured => ({
  name: "demo", file: "demo.mcworld", sha256: "", bytes: 0, warnings: { bySeverity: { caution: 6 }, byCode }, rewrites: [],
  bedrock: run, bedrockPlayer: { ...run, player: { spawned: true, inventory: null, candidates: 0, clicks: [], clicksCompleted: true } },
});
const row = (w: Measured) => markdown({ commit: "0000000", dirty: false, createdAt: "", ticks: 600, clicks: 10, worlds: [{ ...w, ok: passes(w) }] })
  .split("\n").find((line) => line.startsWith("| demo.mcworld |"));

it("分類できない警告が 1 件でもあれば要確認にする (#1301)", () => {
  expect(row(world({ ENTITY_MANNEQUIN_SKIN: 6 }))).toBe("| demo.mcworld | 0.0 MB | 0 | 6 | 0 | — | 操作は未確認 | 通過 |");
  expect(row(world({ ENTITY_MANNEQUIN_SKIN: 5, UNCLASSIFIED: 1 }))).toBe("| demo.mcworld | 0.0 MB | 0 | 6 | 1 | — | 操作は未確認 | 要確認 |");
});

it("ほかの条件が欠けても要確認にする", () => {
  const ok = world({});
  expect(passes(ok)).toBe(true);
  expect(passes({ ...ok, bedrock: { ...run, observationCompleted: false } })).toBe(false);
  expect(passes({ ...ok, bedrock: { ...run, errors: { ...run.errors, tick: { TICK_STOPPED: 1 } } } })).toBe(false);
  expect(passes({ ...ok, bedrockPlayer: run })).toBe(false);
  expect(passes({ ...ok, rewrites: [{ id: "x", status: "unsupported" }] })).toBe(false);
});

it("検証モードの回は、比べた回数を読めて不一致がないことを条件に足す (#1596)", () => {
  const reused = (reuse: Measured["bedrock"]["reuse"]) => passes({ ...world({}), bedrock: { ...run, ...(reuse && { reuse }) } });
  expect(reused({ counts: { hits: { scores: 3 }, mismatches: 0 }, mismatches: [] })).toBe(true);
  expect(reused({ counts: { hits: { scores: 3 }, mismatches: 1 }, mismatches: ["scores"] })).toBe(false);
  expect(reused({ counts: null, mismatches: [] })).toBe(false);
});

it("書き直しは、指定がなければ既定の場所から取り込み、明示の指定で省ける (#1884)", () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-rewrites-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const standard = join(root, "demo", "rewrites");
  mkdirSync(standard, { recursive: true });
  mkdirSync(join(root, "unwritten", "rewrites"), { recursive: true });
  writeFileSync(join(standard, "rewrites.json"), "{}");
  const names = ["demo", "unwritten", "other"], none = new Map<string, string>();
  // 既定の場所に rewrites.json がある仮名だけが取り込まれ、場所がない仮名は今までどおり
  expect([...resolveRewrites(names, none, [], root)]).toEqual([["demo", standard]]);
  expect([...resolveRewrites(names, none, ["demo"], root)]).toEqual([]);
  expect([...resolveRewrites(names, new Map([["demo", "/given"], ["other", "/else"]]), [], root)]).toEqual([["demo", "/given"], ["other", "/else"]]);
  expect(() => resolveRewrites(names, none, ["typo"], root)).toThrow("--no-rewrites typo に対応する --map がありません");
  expect(() => resolveRewrites(names, new Map([["typo", "/given"]]), [], root)).toThrow("--rewrites typo に対応する --map がありません");
  expect(() => resolveRewrites(names, new Map([["demo", "/given"]]), ["demo"], root)).toThrow("両方は指定できません");
});

it("書き直しの場所と件数を出し、要対応があるのに書き直しがない作品は判定の横に出す (#1884)", () => {
  const cells = (w: Measured) => { const all = row(w)!.split(" | "); return [all[5], all.at(-1)]; };
  const left = { ...world({}), warnings: { bySeverity: { action: 2 }, byCode: {} } };
  expect(cells(left)).toEqual(["—", "通過（書き直しなし） |"]);
  expect(cells({ ...left, bedrockPlayer: run })).toEqual(["—", "要確認（書き直しなし） |"]);
  expect(cells({ ...left, rewritesDir: "/srv/demo" })).toEqual(["0 件（`/srv/demo`）", "通過（書き直しなし） |"]);
  expect(cells({ ...left, rewritesDir: join(homedir(), "demo/rewrites"), rewrites: [{ id: "a", status: "adopted" }, { id: "b", status: "adopted" }] }))
    .toEqual(["2 件（`~/demo/rewrites`）：a adopted、b adopted", "通過 |"]);
  expect(cells(world({}))).toEqual(["—", "通過 |"]);
  // 自作のワールドは書き直しの対象にしない
  expect(cells({ ...left, name: "crafting-recipes" })).toEqual(["—", "通過 |"]);
});

it("#48 の表に貼る 1 行を、作品ごとに一式の名前・コミット・判定で出す (#1911)", () => {
  const judged = (w: Measured) => ({ ...w, ok: passes(w) });
  const left = { ...world({}), name: "other", warnings: { bySeverity: { action: 2 }, byCode: {} } };
  const worlds = [judged({ ...world({}), name: "representative-map" }), judged(world({})), judged(left), judged(world({ UNCLASSIFIED: 1 }))];
  expect(statusLines("20261231-0000000", { commit: "0000000", dirty: false, worlds })).toEqual([
    "demo: `20261231-0000000`（コミット `0000000`）。判定：通過",
    "other: `20261231-0000000`（コミット `0000000`）。判定：通過（書き直しなし）",
    "demo: `20261231-0000000`（コミット `0000000`）。判定：要確認",
  ]);
  expect(statusLines("x-dirty", { commit: "0000000", dirty: true, worlds: worlds.slice(1, 2) })).toEqual(["demo: `x-dirty`（コミット `0000000`、未コミットの変更あり）。判定：通過"]);
});

it("人に見えないものがあれば、判定を変えずに種類の数を並べる (#1909)", () => {
  const w: Measured = { ...world({}), invisible: { kinds: [{ kind: "particle", id: "minecraft:dust", lines: 3, entities: 0 }], packs: [] } };
  expect(row(w)!.split(" | ").at(-1)).toBe("通過（見えないもの 1 種） |");
  expect(verdict({ ...w, ok: passes(w) })).toBe("通過");
  expect(row({ ...w, warnings: { bySeverity: { action: 1 }, byCode: {} } })!.split(" | ").at(-1)).toBe("通過（書き直しなし）（見えないもの 1 種） |");
  expect(row({ ...w, invisible: { kinds: [], packs: [] } })!.split(" | ").at(-1)).toBe("通過 |");
  expect(statusLines("x", { commit: "0000000", dirty: false, worlds: [{ ...w, ok: passes(w) }] })).toEqual(["demo: `x`（コミット `0000000`）。判定：通過（見えないもの 1 種）"]);
});

it("ほかの作業と重なった回の印を、判定を変えずに handoff.md に出す (#1931)", () => {
  const w: Measured = { ...world({}), bedrock: { ...run, otherCpu: { wallMs: 10_000, cpuMs: 19_000 }, memory: { availableMb: 300, swapFreeMb: 0, oomKills: 0 } } };
  const text = markdown({ commit: "0000000", dirty: false, createdAt: "", ticks: 600, clicks: 10, worlds: [{ ...w, ok: passes(w) }] });
  expect(text).toContain("回：demo.mcworld（なし、重なり・メモリ不足）。");
  expect(text).toContain("| demo.mcworld | なし | 1.90 | — | 300 / 0 | **重なり**・**メモリ不足** |");
  expect(row(w)).toBe(row(world({})));
});

it("手順があれば、どの操作の後にも止まらないことを条件に足す (#1520)", () => {
  const actions = parseActions(JSON.stringify({ actions: [{ do: "press", at: [1, 2, 3], label: "a|b" }, { do: "wait", ticks: 5 }] }));
  const one = (index: number, more = {}) => ({ index, input: { ray: true }, done: true, stopped: false, runTick: { ticks: 20, max: 7, over50: 0 }, started: 2, failedLines: {}, slowTicks: 0, ...more });
  const operated = (results: ReturnType<typeof one>[], actionsCompleted = true): Measured => ({ ...world({}), actions,
    bedrockActions: { ...run, player: { spawned: true, inventory: null, candidates: null, clicks: [], clicksCompleted: false, actions: results, actionsCompleted } } });
  const cells = (w: Measured) => row(w)!.split(" | ").slice(-2).join(" ");
  expect(cells(operated([one(0), one(1)]))).toBe("2 件とも停止なし 通過 |");
  expect(cells(operated([one(0, { stopped: true })]))).toBe("1 / 2 件目で停止 要確認 |");
  expect(cells(operated([one(0), one(1, { done: false, error: "too far" })]))).toBe("1 / 2 件を行えなかった 要確認 |");
  // 条件に合わずに省いた操作は、行えなかったことにしない (#1717)
  expect(cells(operated([one(0), one(1, { skipped: true })]))).toBe("2 件とも停止なし（うち 1 件は条件に合わず省いた） 通過 |");
  // BDS が途中で落ちると、結果が足りないまま終わる
  expect(cells(operated([one(0)], false))).toBe("1 / 2 件で中断 要確認 |");
  expect(passes({ ...world({}), actions })).toBe(false);
  const text = markdown({ commit: "0000000", dirty: false, createdAt: "", ticks: 600, clicks: 10, worlds: [{ ...operated([one(0, { stopped: true, failedLines: { "COMMAND_FAILED no_entity": 3 } })]), ok: false }] });
  expect(text).toContain("| demo.mcworld | 1 | ボタン・レバー 1 2 3：a\\|b | ○ | 止まった | 7 / 20 | 0 | 0 | 2 | COMMAND_FAILED no_entity 3 | ○ |");
  expect(text).toContain("| demo.mcworld | 2 | 待つ 5 tick | 未実行 |");
});

it("人の条件を通らない操作に頼った場面があれば「通過」と書かない (#1866)", () => {
  const actions = parseActions(JSON.stringify({ actions: ["門", "庭", "塔"].map((scene) => ({ do: "press", at: [1, 2, 3], scene })) }));
  const judged = (rays: boolean[], more: Partial<Measured> = {}) => {
    const results = rays.map((ray, index) => ({ index, input: { ray }, done: true, stopped: false, runTick: { ticks: 20, max: 7, over50: 0 }, started: 0, failedLines: {}, slowTicks: 0 }));
    const w: Measured = { ...world({}), actions, bedrockActions: { ...run, player: { spawned: true, inventory: null, candidates: null, clicks: [], clicksCompleted: false, actions: results, actionsCompleted: true } }, ...more };
    return [passes(w), verdict({ ...w, ok: passes(w) }), row(w)!.split(" | ").at(-1)];
  };
  expect(judged([true, true, true])).toEqual([true, "通過", "通過 |"]);
  expect(judged([true, false, false])).toEqual([true, "機械では進む（人の条件は未確認 2 場面）", "機械では進む（人の条件は未確認 2 場面） |"]);
  // The machine's own failure comes first, and a missing rewrite is still told.
  expect(judged([true, false], {})).toEqual([false, "要確認", "要確認 |"]);
  expect(judged([true, false, true], { warnings: { bySeverity: { action: 1 }, byCode: {} } })[2]).toBe("機械では進む（人の条件は未確認 1 場面）（書き直しなし） |");
});

it("操作の手順の誤りを、何件目かと一緒に知らせる (#1520)", () => {
  const parse = (...actions: unknown[]) => () => parseActions(JSON.stringify({ actions }));
  expect(parse({ do: "stand", at: [0, 1, 2], hold: 3 })()).toEqual([{ do: "stand", at: [0, 1, 2], hold: 3, ticks: 20 }]);
  expect(parse()).toThrow("1〜1000 件");
  expect(parse({ do: "wait", ticks: 1 }, { do: "fly" })).toThrow("2 件目: do は");
  expect(parse({ do: "wait" })).toThrow("ticks が必要");
  expect(parse({ do: "press", at: [0.5, 1, 2] })).toThrow("at は [x, y, z]");
  expect(parse({ do: "stand", at: [0, 1, 2] })).toThrow("hold は");
  expect(parse({ do: "press", at: [0, 1, 2], hold: 3 })).toThrow("使えない項目があります: hold");
  // 判定・着地・道具の操作 (#1595)
  const steps = [
    { do: "move", to: [0.5, 1, 2.5], land: true, ticks: 20 }, { do: "hold", item: "minecraft:iron_pickaxe", ticks: 20 },
    { do: "break", at: [0, 1, 2], ticks: 20 }, { do: "jump", ticks: 12 },
    { do: "expect", storage: "demo:", key: "solved", value: 2, ticks: 100 }, { do: "expect", at: [0, 1, 2], block: "minecraft:air", ticks: 20 },
  ];
  expect(parse(...steps)()).toEqual(steps);
  expect(steps.map((step) => describeAction(step as PlayerAction))).toEqual([
    "移動 0.5 1 2.5（着地を確かめる）", "持つ minecraft:iron_pickaxe", "壊す 0 1 2", "跳ぶ", "判定 demo: solved = 2", "判定 0 1 2 = minecraft:air",
  ]);
  expect(parse({ do: "expect", storage: "demo:", key: "solved" })).toThrow("storage・key・value か、score・objective・value か、at・block の組");
  expect(parse({ do: "expect", storage: "demo:", key: "a", value: 1, at: [0, 1, 2], block: "minecraft:air" })).toThrow("の組");
  // スコアの判定と、タグで探す右クリック (#1716)
  const judged = [
    { do: "expect", score: "#left", objective: "demo", value: -3, ticks: 20 }, { do: "right_click", tag: "demo_open", ticks: 20 }, { do: "right_click", at: [0.5, 1, 2], ticks: 20 },
  ];
  expect(parse(...judged)()).toEqual(judged);
  expect(judged.map((step) => describeAction(step as PlayerAction))).toEqual(["判定 demo #left = -3", "右クリック タグ demo_open", "右クリック 0.5 1 2"]);
  expect(parse({ do: "expect", score: "a", value: 1 })).toThrow("の組");
  expect(parse({ do: "expect", score: "a", objective: "demo", value: "1" })).toThrow("スコアの value は整数");
  expect(parse({ do: "right_click", tag: "a", at: [0, 1, 2] })).toThrow("at か tag のどちらか");
  expect(parse({ do: "right_click" })).toThrow("at は [x, y, z]");
  expect(parse({ do: "left_click", tag: "a" })).toThrow("使えない項目があります: tag");
  // 歩く・投げる・使う・出し入れ・殴る (#1732)
  const more = [
    { do: "walk", to: [0.5, 1, 2.5], ticks: 20 }, { do: "throw", count: 2, toward: [1, 2, 3], ticks: 20 }, { do: "use", at: [0, 1, 2], face: "north", ticks: 20 },
    { do: "put", at: [0, 1, 2], item: "minecraft:dirt", count: 3, slot: 0, ticks: 20 }, { do: "take", at: [0, 1, 2], item: "minecraft:dirt", count: 1, ticks: 20 },
    { do: "hit", type: "minecraft:fireball", ticks: 100 }, { do: "sneak", hold: 5, ticks: 20 },
    { do: "hit", type: "minecraft:fireball", at: [1, 2, 3], toward: [4, 5, 6], ticks: 20 },
  ];
  expect(parse(...more)()).toEqual(more);
  expect(more.map((step) => describeAction(step as PlayerAction))).toEqual([
    "歩く 0.5 1 2.5", "投げる 2 個（1 2 3 へ）", "ブロックに使う 0 1 2（north）", "容器に入れる 0 1 2 minecraft:dirt 3 個（スロット 0）",
    "容器から取る 0 1 2 minecraft:dirt 1 個", "殴る minecraft:fireball", "しゃがむ 5 tick", "殴る minecraft:fireball 1 2 3（4 5 6 へ）",
  ]);
  expect(parse({ do: "throw" }, { do: "use", at: [0, 1, 2] })()).toMatchObject([{ count: 1 }, { face: "up" }]);
  expect(parse({ do: "use", at: [0, 1, 2], face: "top" })).toThrow("face は");
  expect(parse({ do: "put", at: [0, 1, 2], item: "a", count: 0 })).toThrow("count は");
  expect(parse({ do: "take", at: [0, 1, 2], item: "a", slot: 54 })).toThrow("slot は");
  expect(parse({ do: "hit", at: [0, 1, 2] })).toThrow("type は");
  expect(parse({ do: "hold", item: "" })).toThrow("item は空でない文字列");
  const swap = { do: "put", at: [0, 1, 2], item: "a", count: 1, slot: 3, swap: true, ticks: 20 };
  expect(parse(swap)()).toEqual([swap]);
  expect(describeAction(swap as PlayerAction)).toBe("容器に入れる 0 1 2 a 1 個（スロット 3と入れ替え）");
  expect(parse({ do: "put", at: [0, 1, 2], item: "a", swap: true })).toThrow("swap は");
  expect(parse({ do: "sneak" })).toThrow("hold は");
  // 空中で使う・バンドルに入れる (#1608)
  const items = [{ do: "use_item", ticks: 20 }, { do: "use_item", toward: [1, 2, 3], ticks: 20 }, { do: "pack", item: "minecraft:dirt", count: 1, ticks: 20 }];
  expect(parse(...items.map(({ count, ...step }) => step))()).toEqual(items);
  expect(items.map((step) => describeAction(step as PlayerAction))).toEqual(["使う", "使う 1 2 3 へ", "バンドルに入れる minecraft:dirt 1 個"]);
  expect(parse({ do: "pack" })).toThrow("item は空でない文字列");
  // 伏せる (#1609)
  const crawl = [{ do: "crawl", on: true, ticks: 20 }, { do: "crawl", on: false, ticks: 20 }];
  expect(parse({ do: "crawl" }, crawl[1]!)()).toEqual(crawl);
  expect(crawl.map((step) => describeAction(step as PlayerAction))).toEqual(["伏せる", "伏せる （やめて立つ）"]);
  expect(parse({ do: "crawl", on: 1 })).toThrow("on は");
  expect(parse({ do: "move", to: [0, 1, 2], land: 1 })).toThrow("land は");
  // 場面 (#1866)
  expect(parse({ do: "jump", scene: "謎1" })()).toEqual([{ do: "jump", scene: "謎1", ticks: 20 }]);
  expect(parse({ do: "jump", scene: " " })).toThrow("scene は");
  // 仕掛けで移る所の印 (#1787)
  expect(parse({ do: "move", to: [0, 1, 2], route: false }, { do: "move", to: [0, 1, 2], route: true })()).toEqual([
    { do: "move", to: [0, 1, 2], route: false, ticks: 20 }, { do: "move", to: [0, 1, 2], ticks: 20 },
  ]);
  expect(describeAction({ do: "move", to: [0, 1, 2], route: false, ticks: 20 })).toBe("移動 0 1 2（仕掛けで移る）");
  expect(parse({ do: "move", to: [0, 1, 2], route: "no" })).toThrow("route は");
  // 見る・範囲の中のブロック・復活 (#1745)
  const range = { block: "minecraft:stone_button", from: [0, 1, 2], to: [3, 1, 5] };
  const found = [
    { do: "look", at: [0.5, 1, 2], ticks: 20 }, { do: "look", entity: "@e[tag=demo,c=1]", ticks: 20 }, { do: "press", ...range, ticks: 20 },
    { do: "use", ...range, face: "north", ticks: 20 }, { do: "respawn", ticks: 200 },
  ];
  expect(parse(...found)()).toEqual(found);
  expect(found.map((step) => describeAction(step as PlayerAction))).toEqual([
    "見る 0.5 1 2", "見る @e[tag=demo,c=1]", "ボタン・レバー 0 1 2 から 3 1 5 の minecraft:stone_button",
    "ブロックに使う 0 1 2 から 3 1 5 の minecraft:stone_button（north）", "復活",
  ]);
  expect(parse({ do: "look", at: [0, 1, 2], entity: "@e" })).toThrow("at か entity のどちらか");
  expect(parse({ do: "look", entity: "demo" })).toThrow("統合版のセレクタ");
  expect(parse({ do: "press", at: [0, 1, 2], ...range })).toThrow("at か、block・from・to の組");
  expect(parse({ do: "press", block: "a", from: [0, 1, 2] })).toThrow("at か、block・from・to の組");
  expect(parse({ do: "press", ...range, to: [100, 100, 100] })).toThrow("32768 ブロックまで");
  // 条件に合うときだけ行う・作業台で作る (#1717)
  const drawn = [
    { do: "hold", item: "minecraft:dirt", when: [{ storage: "demo:", key: "answers.0", value: 3 }, { at: [0, 1, 2], block: "minecraft:air" }], ticks: 20 },
    { do: "expect", score: "#left", objective: "demo", value: 1, when: [{ score: "#round", objective: "demo", value: 2 }], ticks: 20 },
    { do: "craft", at: [0, 1, 2], uses: { "minecraft:diamond": 2, "minecraft:stick": 1 }, item: "minecraft:diamond_sword", count: 1, ticks: 20 },
  ];
  expect(parse(...drawn)()).toEqual(drawn);
  expect(parse({ do: "wait", ticks: 1, when: { at: [0, 1, 2], block: "a" } })()).toEqual([{ do: "wait", ticks: 1, when: [{ at: [0, 1, 2], block: "a" }] }]);
  expect(drawn.map((step) => describeAction(step as unknown as PlayerAction))).toEqual([
    "［demo: answers.0 = 3、0 1 2 = minecraft:air のとき］持つ minecraft:dirt", "［demo #round = 2 のとき］判定 demo #left = 1",
    "作業台で作る 0 1 2 で minecraft:diamond_sword 1 個（minecraft:diamond 2、minecraft:stick 1）",
  ]);
  expect(parse({ do: "wait", ticks: 1, when: [] })).toThrow("when が空です");
  expect(parse({ do: "wait", ticks: 1, when: "a" })).toThrow("when は条件のオブジェクト");
  expect(parse({ do: "wait", ticks: 1, when: { score: "a", value: 1 } })).toThrow("when は storage・key・value か");
  expect(parse({ do: "wait", ticks: 1, when: { at: [0, 1, 2], block: "a", not: true } })).toThrow("when に使えない項目があります: not");
  expect(parse({ do: "craft", at: [0, 1, 2], item: "a", uses: {} })).toThrow("uses は");
  expect(parse({ do: "craft", at: [0, 1, 2], item: "a", uses: { b: 0 } })).toThrow("uses の b は");
  expect(() => readActions(fileURLToPath(new URL("../packages/bridge/src/representative-map/handoff-actions.json", import.meta.url)))).not.toThrow();
});
