// 合流・ループするコマンドブロックのチェーンの動き（#463）。コマンドブロックが自分の動いた回数を数える。
import { expect, it } from "vitest";
import { runBedrock, runJava } from "./scenario/run.ts";
import type { Action, Facing, Scenario, ScenarioCommandBlock, Vec3 } from "./scenario/types.ts";

const Y = -55;
const count = (name: string) => `scoreboard players add ${name} cs 1`;
type Options = Partial<Pick<ScenarioCommandBlock, "conditional" | "alwaysActive">>;
const block = (kind: ScenarioCommandBlock["kind"], x: number, z: number, facing: Facing, command: string, options: Options = {}): ScenarioCommandBlock =>
  ({ pos: [x, Y, z] as Vec3, kind, facing, command, ...options });
const head = (x: number, z: number, facing: Facing, command: string, kind: "impulse" | "repeat" = "impulse") =>
  block(kind, x, z, facing, command, { alwaysActive: false });
const power = (x: number, z: number): Action => ({ run: `setblock ${x} ${Y} ${z} minecraft:redstone_block` });
const cut = (x: number, z: number): Action => ({ run: `setblock ${x} ${Y} ${z} minecraft:air` });

/** 北から H1、東から H2 が J に入り、J の先が T。両方の起点は (x+1, z) に接する。J は、動いた時点の起点の数も残す */
const join = (id: string, x: number, z: number, options: { kind?: "impulse" | "repeat"; h1?: string; h2?: string; conditional?: boolean } = {}) => [
  head(x, z, "south", options.h1 ?? count(`${id}.heads`), options.kind),
  head(x + 1, z + 1, "west", options.h2 ?? count(`${id}.heads`), options.kind),
  block("chain", x, z + 1, "south", count(`${id}.J`), { conditional: options.conditional ?? false }),
  block("chain", x, z + 2, "south", `scoreboard players operation ${id}.seen cs = ${id}.heads cs`),
  block("chain", x, z + 3, "south", count(`${id}.T`)),
];
/** 北から A に入り、A → B → C → D → A と回る */
const loop = (id: string, x: number, z: number, kind: "impulse" | "repeat" = "impulse") => [
  head(x, z, "south", count(`${id}.H`), kind),
  block("chain", x, z + 1, "east", count(`${id}.A`)),
  block("chain", x + 1, z + 1, "south", count(`${id}.B`)),
  block("chain", x + 1, z + 2, "west", count(`${id}.C`)),
  block("chain", x, z + 2, "north", count(`${id}.D`)),
];
const fails = "execute if score #none cs matches 1 run scoreboard players add #none cs 1";

const scenario: Scenario = {
  id: "chain-shapes",
  description: "合流・ループするチェーンで、各ブロックが動いた回数を数える",
  setup: ["scoreboard objectives add cs dummy"],
  actions: [
    { commandBlocks: [
      ...join("same", 4, 4),
      ...join("apart", 10, 4),
      // J の後ろは H1。H2 だけを動かす
      ...join("unmet", 16, 4, { conditional: true }),
      // H1 が成功した後に、失敗する H2 から入る
      ...join("met", 22, 4, { conditional: true, h2: fails }),
      ...join("repeat", 28, 4, { kind: "repeat" }),
      ...loop("loop", 4, 14),
      ...loop("spin", 10, 14, "repeat"),
      // 輪の途中の P1 に横から入る。P1 の後ろは輪の最後に動く P0
      head(21, 14, "south", count("late.H")),
      block("chain", 20, 15, "east", count("late.P0")),
      block("chain", 21, 15, "east", count("late.P1"), { conditional: true }),
      block("chain", 22, 15, "south", count("late.P2")),
      block("chain", 22, 16, "west", count("late.P3")),
      block("chain", 21, 16, "west", count("late.P4")),
      block("chain", 20, 16, "north", count("late.P5")),
    ] },
    power(5, 4),
    power(10, 3), { ticks: 10 }, power(12, 5),
    power(18, 5),
    power(22, 3), { ticks: 10 }, power(24, 5),
    power(4, 13),
    power(21, 13),
    power(29, 4), power(10, 13), { ticks: 20 }, cut(29, 4), cut(10, 13),
    { ticks: 10 },
  ],
  observe: { scores: ["cs"] },
};

/** 上限を小さくして、輪と、条件が満たされないブロックを含む一本道が、何個目で止まるかを見る */
const limited = (limit: number): Scenario => {
  const actions = (rule: string): Action[] => [
    { commandBlocks: [
      ...loop("loop", 4, 4),
      head(10, 4, "south", fails),
      ...["a", "b", "c", "d", "e"].map((name, i) => block("chain", 10, 5 + i, "south", count(`line.${name}`), { conditional: i < 2 })),
    ] },
    { run: `gamerule ${rule} ${limit}` },
    power(4, 3), power(10, 3), { ticks: 10 },
  ];
  return {
    id: "chain-limit", description: "コマンドの連鎖の上限を小さくして、各ブロックが動いた回数を数える", setup: ["scoreboard objectives add cs dummy"],
    actions: actions("max_command_sequence_length"), bedrock: { actions: actions("maxcommandchainlength") }, observe: { scores: ["cs"] },
  };
};

/** 両エディションで同じ。リピートは動いた tick 数が実行ごとに違うので、回数の比だけを見る */
function check(edition: string, cs: Record<string, number> | undefined): void {
  console.log(`${edition}: ${JSON.stringify(cs)}`);
  const { repeat, spin, ...once } = Object.groupBy(Object.entries(cs ?? {}), ([name]) => name.split(".")[0]!);
  const counts = (rows: [string, number][] | undefined) => Object.fromEntries((rows ?? []).map(([name, n]) => [name.split(".")[1]!, n]));
  expect(Object.fromEntries(Object.entries(once).map(([id, rows]) => [id, counts(rows)]))).toEqual({
    // 同じ tick の 2 つ目の起点は、もう動いた J で止まる。J が見る起点は 1 つ
    same: { heads: 2, J: 1, seen: 1, T: 1 },
    apart: { heads: 2, J: 2, seen: 2, T: 2 },
    // 条件付きの J は、直前に動いた H2 でなく、後ろの H1 の成否を読む
    unmet: { heads: 1, seen: 1, T: 1 },
    met: { heads: 1, J: 2, seen: 1, T: 2 },
    loop: { H: 1, A: 1, B: 1, C: 1, D: 1 },
    // P1 は 1 周目は条件が満たされず、後ろの P0 が動いた後の 2 回目で動く。P2 で止まる
    late: { H: 1, P0: 1, P1: 1, P2: 1, P3: 1, P4: 1, P5: 1 },
  });
  const joined = counts(repeat), ring = counts(spin);
  expect(joined.J).toBeGreaterThan(5);
  expect(joined).toEqual({ heads: joined.J! * 2, J: joined.J, seen: joined.J! * 2 - 1, T: joined.J });
  expect(ring.H).toBeGreaterThan(5);
  expect(ring).toEqual({ H: ring.H, A: ring.H, B: ring.H, C: ring.H, D: ring.H });
}
/** 条件が満たされないブロックも 1 個と数える */
const cutAtThree = { "loop.H": 1, "loop.A": 1, "loop.B": 1, "loop.C": 1, "line.c": 1 };

it("runs each block of joined and looping chains once per tick on Java", async () => {
  check("Java", (await runJava(scenario)).state.scores?.cs);
  expect((await runJava(limited(3))).state.scores?.cs).toEqual(cutAtThree);
}, 600_000);

it("runs each block of joined and looping chains once per tick on BDS", async () => {
  check("BDS", (await runBedrock(scenario)).state.scores?.cs);
  expect((await runBedrock(limited(3))).state.scores?.cs).toEqual(cutAtThree);
}, 600_000);
