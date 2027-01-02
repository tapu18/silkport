// `scriptevent probe:run` を受けて spreadplayers を BE で試す（#1941）。変換後のランタイムと同じく Script の runCommand で実行する。
import { system, world, type Entity } from "@minecraft/server";
import { spreadPoints } from "../../packages/core/src/features/entity/spread-players.ts";
import { landingOf } from "../../packages/runtime-host/src/landing.ts";
import { groups, summarize, tight, type At, type Case } from "./cases.ts";

const dim = () => world.getDimension("overworld");
const run = (command: string): number | string => {
  try { return dim().runCommand(command).successCount; } catch (e) { return String(e).replace(/^CommandError: (Error occurred with parsing command params: )?/, "").trim().slice(0, 160); }
};
const say = (key: string, value: unknown) => console.log(`SPREAD ${JSON.stringify({ key, value })}`);

function* probe(): Generator<void, void> {
  const pigs: Entity[] = [];
  for (let i = 0; i < 100; i++) {
    const pig = dim().spawnEntity("minecraft:pig", { x: 4.5, y: -60, z: 4.5 });
    pigs.push(pig);
  }
  for (const [group, cases] of Object.entries(groups) as [string, Case[]][]) {
    const out: Record<string, unknown> = {};
    for (const test of cases) {
      const [cx, cz] = test.center ?? ["32", "32"];
      for (const [y, java, bedrock] of test.layers ?? []) { const placed = run(`fill 12 ${y} 12 52 ${y} 52 ${bedrock ?? java}`); if (placed !== 1) say("fill failed", [test.key, placed]); }
      for (const pig of pigs) pig.removeTag("spread");
      const used = pigs.slice(0, test.pigs);
      for (const pig of used) pig.addTag("spread");
      const runs = Array.from({ length: test.repeat ?? 1 }, () => {
        for (const pig of used) pig.teleport({ x: 4.5, y: -60, z: 4.5 });
        const ok = run(`spreadplayers ${cx} ${cz} ${test.distance} ${test.range} @e[tag=spread]${test.under === undefined ? "" : ` ${test.under}`}`);
        return { ok, at: used.map(({ location: { x, y, z } }): At => [x, y, z]) };
      });
      const summary = summarize(test, runs) as { ok: number };
      out[test.key] = test.bedrockMayFail ? { ...summary, ok: summary.ok > 0 ? "sometimes" : 0 } : summary;
      for (const pig of used) pig.teleport({ x: 4.5, y: -60, z: 4.5 });
      if (test.layers) { run("fill 12 -60 12 52 -50 52 air"); run("fill 12 -61 12 52 -61 52 grass_block"); }
      yield;
    }
    say(group, out);
  }
  for (const pig of pigs) pig.removeTag("spread");
  pigs[0]!.addTag("spread");
  const far = run("spreadplayers 5000 5000 0 5 @e[tag=spread]");
  say("far", far);
  // 変換後のランタイムが使う計算の、上限に当たるときの所要時間（ミリ秒。揺れるので照合しない）
  const timed = (f: () => unknown) => { const start = Date.now(); const result = f(); return [Date.now() - start, result !== undefined]; };
  const spread = (count: number, distance: number, range: number, surface: (x: number, z: number) => number | undefined) =>
    timed(() => spreadPoints({ center: [32, 32], distance, range, count, random: Math.random, surface }));
  const time: Record<string, unknown> = {};
  time["4 pigs, open sky"] = spread(4, 3, 20, (x, z) => landingOf(dim(), x, z));
  yield;
  time["columns limit, no floor"] = spread(4, 0, 1000, (x, z) => { landingOf(dim(), x & 63, z & 63); return undefined; });
  yield;
  time["pairs limit, 20 pigs too close"] = spread(20, 3, 5, () => 0);
  yield;
  time["pairs limit, 100 pigs too close"] = spread(100, 9, 40, () => 0);
  yield;
  time["100 pigs, 10 apart in 100"] = spread(100, 10, 100, () => 0);
  console.log(`TIMED ${JSON.stringify(time)}`);
  console.log("SPREAD_DONE");
}
/** 間隔と範囲の各組を `times` 回散らし、成功した回数を数える（#2259） */
function* rates(times: number): Generator<void, void> {
  const pigs = Array.from({ length: 50 }, () => dim().spawnEntity("minecraft:pig", { x: 4.5, y: -60, z: 4.5 }));
  for (const { key, distance, range, pigs: count } of tight) {
    for (const [i, pig] of pigs.entries()) { pig.removeTag("spread"); if (i < count) pig.addTag("spread"); }
    let ok = 0;
    for (let i = 0; i < times; i++) {
      const result = run(`spreadplayers 32 32 ${distance} ${range} @e[tag=spread]`);
      if (typeof result === "number" && result > 0) ok++;
      yield;
    }
    say(key, ok);
  }
  console.log("SPREAD_DONE");
}
system.afterEvents.scriptEventReceive.subscribe(({ id, message }) => {
  if (id === "probe:run") system.runJob(probe());
  if (id === "probe:rates") system.runJob(rates(Number(message)));
});
