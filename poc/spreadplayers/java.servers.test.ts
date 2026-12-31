// #1941: Java の spreadplayers の高さ・中心・間隔・置ける場所と結果の値を記録する。
// JE2BE_SPREADPLAYERS_RECORD=1 で results.java.json を書き直す。
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { groups, summarize, type At } from "./cases.ts";

const file = new URL("./results.java.json", import.meta.url);

it("records where Java spreads entities", async () => {
  const java = await startScenarioJava();
  const results: Record<string, Record<string, unknown>> = {};
  try {
    const exec = async (command: string) => (await java.exec(command)).trim();
    await exec("scoreboard objectives add r dummy");
    await exec("gamerule spawn_mobs false");
    await exec("forceload add 0 0 63 63");
    const count = async (command: string) => {
      await exec("scoreboard players set v r -99");
      const message = await exec(`execute store result score v r run ${command}`);
      const value = Number(/has (-?\d+)/.exec(await exec("scoreboard players get v r"))![1]);
      return value === -99 ? message.slice(0, 160) : value;
    };
    for (const [group, cases] of Object.entries(groups)) {
      results[group] = {};
      for (const test of cases) {
        const [cx, cz] = test.center ?? ["32", "32"];
        for (const [y, id] of test.layers ?? []) expect(await exec(`fill 12 ${y} 12 52 ${y} 52 ${id}`)).toMatch(/filled/);
        await exec("kill @e[type=pig]");
        for (let i = 0; i < test.pigs; i++) await exec('summon pig 4.5 -60 4.5 {Tags:["spread"],NoAI:1b,NoGravity:1b,Invulnerable:1b}');
        const runs = [];
        for (let i = 0; i < (test.repeat ?? 1); i++) {
          const ok = await count(`spreadplayers ${cx} ${cz} ${test.distance} ${test.range} ${test.under === undefined ? "" : `under ${test.under} `}false @e[tag=spread]`);
          const text = await exec("execute as @e[tag=spread] run data get entity @s Pos");
          runs.push({ ok, at: [...text.matchAll(/\[(-?[\d.E-]+)d, (-?[\d.E-]+)d, (-?[\d.E-]+)d\]/g)].map(([, ...at]) => at.map(Number) as At) });
        }
        results[group][test.key] = summarize(test, runs);
        if (test.layers) { await exec("fill 12 -60 12 52 -50 52 air"); await exec("fill 12 -61 12 52 -61 52 grass_block"); }
      }
    }
    // respectTeams：数えるのはチームの数で、チームのないものは 1 組になる
    await exec("kill @e[type=pig]");
    await exec("team add red");
    for (const team of ["red", "red", "", "", ""]) await exec(`summon pig 4.5 -60 4.5 {Tags:["spread"],NoAI:1b,NoGravity:1b${team && `,Team:"${team}"`}}`);
    results.teams = {};
    for (const flag of ["false", "true"]) results.teams[flag] = await count(`spreadplayers 32 32 3 10 ${flag} @e[tag=spread]`);
    results.others = { far: await count("spreadplayers 5000 5000 0 5 false @e[tag=spread]") };
  } finally { await java.stop(); }
  if (process.env.JE2BE_SPREADPLAYERS_RECORD) writeFileSync(file, `${JSON.stringify(results, null, 1)}\n`);
  expect(results).toEqual(JSON.parse(readFileSync(file, "utf8")));
}, 300_000);
