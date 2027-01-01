// #1188: how Java loads weather_state and next_weather_age of a copper golem from the NBT of a summon and from a saved world.
// JE2BE_GOLEM_RESULTS=1 を付けると results.initial-weather.json を書き直す。
import { readFileSync, writeFileSync } from "node:fs";
import { JavaServer } from "@je2be/bridge";
import { expect, it } from "vitest";
import { javaTicks } from "../../packages/bridge/src/scenario/run-java.ts";

const resultsFile = new URL("./results.initial-weather.json", import.meta.url);
const states = ["unaffected", "exposed", "weathered", "oxidized"];
const cases: Record<string, string> = {
  none: "",
  ...Object.fromEntries(states.flatMap(state => [[state, `weather_state:"${state}"`], [`${state}_waxed`, `weather_state:"${state}",next_weather_age:-2L`]])),
  waxed_only: "next_weather_age:-2L", waxed_int: "next_weather_age:-2", waxed_double: "next_weather_age:-2.9d", age_text: 'next_weather_age:"-2"', age_minus_3: "next_weather_age:-3L",
  unset: 'weather_state:"exposed",next_weather_age:-1L', past: 'weather_state:"exposed",next_weather_age:1L', future: 'weather_state:"exposed",next_weather_age:999999999L',
  unknown: 'weather_state:"rusty"', upper: 'weather_state:"Exposed"', namespaced: 'weather_state:"minecraft:exposed"', number: "weather_state:2",
};
const names = Object.keys(cases);
const statues = 16;

it("records how Java loads the oxidation of a copper golem", async () => {
  let java = await JavaServer.start();
  try {
    const run = (command: string) => java.exec(command);
    const value = async (tag: string, path: string) => (await run(`data get entity @e[tag=${tag},limit=1] ${path}`)).replace(/^.*? data: /, "").replace(/^Found no elements.*$/, "none");
    // A deadline that Java drew itself differs for each golem: only its distance from now is checked.
    const read = async () => {
      const now = Number(/(\d+)/.exec(await run("time query gametime"))![1]);
      const rows: Record<string, string> = {};
      for (const name of names) {
        const age = await value(name, "next_weather_age"), left = Number.parseInt(age) - now;
        rows[name] = `${await value(name, "weather_state")} ${left >= 500_000 && left <= 552_000 ? "drawn" : age}`;
      }
      return rows;
    };
    await run("gamerule spawn_mobs false");
    await run("tick freeze");
    await run("forceload add 0 0 63 63");
    await run("fill 0 -61 0 63 -61 63 stone");
    for (const [i, name] of names.entries()) {
      const x = 2 + i % 8 * 3, z = 2 + Math.floor(i / 8) * 3;
      // The feet are in a slab, so an oxidized golem does not change into a statue (#1292).
      await run(`setblock ${x} -60 ${z} stone_slab`);
      expect(await run(`summon copper_golem ${x}.5 -59.5 ${z}.5 {NoAI:1b,Tags:["${name}"]${cases[name] && "," + cases[name]}}`)).toMatch(/Summoned/);
    }
    const summoned = await read();
    await javaTicks(java, 5);
    const later = await read();
    java = await java.restart();
    await run("tick freeze");
    const restarted = await read();
    for (const [i, waxed] of [false, true].entries()) for (let n = 0; n < statues; n++) {
      await run(`summon copper_golem ${2 + n * 3}.5 -60 ${40 + i * 4}.5 {NoAI:1b,Tags:["${waxed ? "kept" : "turned"}"],weather_state:"oxidized"${waxed ? ",next_weather_age:-2L" : ""}}`);
    }
    const gametime = async () => Number(/(\d+)/.exec(await run("time query gametime"))![1]);
    const end = await gametime() + 3000;
    await run("tick sprint 3000");
    await expect.poll(gametime, {timeout: 60_000, interval: 200}).toBeGreaterThanOrEqual(end);
    const count = async (tag: string) => Number(/count: (\d+)/i.exec(await run(`execute if entity @e[tag=${tag}]`))?.[1] ?? 0);
    const results = {summoned, later, restarted, statues: {golems: statues, oxidizedLeft: await count("turned"), waxedLeft: await count("kept")}};
    if (process.env.JE2BE_GOLEM_RESULTS) writeFileSync(resultsFile, JSON.stringify(results, null, 2) + "\n");
    expect(results).toEqual(JSON.parse(readFileSync(resultsFile, "utf8")));
  } finally {
    await java.stop();
  }
}, 240_000);
