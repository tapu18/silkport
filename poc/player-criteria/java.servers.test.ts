import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { withBot } from "../tellraw-click/java-client.ts";

const resultsFile = new URL("./results.java.json", import.meta.url), bot = "StateBot";
/** Each runs in a function of its own, whose last line tells whether Java got there. */
const readOnly: Record<string, string> = {
  "set": `scoreboard players set ${bot} food 3`,
  "operation": `scoreboard players operation @a food = Seven d`,
  "read an unset score": "scoreboard players operation Copy d = Nobody food",
  "display name of an unset score": 'scoreboard players display name Named food "x"',
  "store into an unset score": "execute store result score Stored food run scoreboard players get Seven d",
  "store into a set score": `execute store result score ${bot} food run scoreboard players get Seven d`,
  "swap with a set score": `scoreboard players operation Swapped d >< ${bot} food`,
};
const experience = ["add @ 5 points", "add @ 3 levels", "add @ 20 points", "set @ 2 levels", "set @ 0 points", "add @ -4 points", "add @ -100 levels"];

it("measures the read-only criteria, xp and air on Java (#2052)", async () => {
  const functions = Object.fromEntries(Object.values(readOnly).map((line, index) => [`probe:r${index}`, ["scoreboard players set #end d 0", line, "scoreboard players set #end d 1"]]));
  const tick = [`execute if score ${bot} air = ${bot} air unless score ${bot} air = ${bot} old run function probe:air`];
  const all = {...functions, "probe:tick": tick, "probe:air": [
    "data modify storage probe:seen air append value 0", `execute store result storage probe:seen air[-1] int 1 run scoreboard players get ${bot} air`, `scoreboard players operation ${bot} old = ${bot} air`]};
  const server = await startScenarioJava({functions: all});
  const results: Record<string, unknown> = {};
  try {
    const run = (command: string) => server.exec(command), pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    for (const line of ["food food", "xp xp", "air air", "d dummy", "old dummy"]) await run(`scoreboard objectives add ${line}`);
    await run("data modify storage probe:seen air set value []");
    await loadScenarioDatapack(server, {functions: all, functionTags: {"minecraft:tick": {values: ["probe:tick"]}}}, []);
    const score = async (holder: string, objective: string) => {
      const value = /has (-?\d+) \[/.exec(await run(`scoreboard players get ${holder} ${objective}`));
      return value ? Number(value[1]) : null;
    };
    await withBot(server, bot, undefined, async client => {
      await run(`tp ${bot} 7.5 -60 2.5`);
      await pause(500);
      for (const [index, name] of Object.keys(readOnly).entries()) {
        await run("scoreboard players set Seven d 7");
        await run(`function probe:r${index}`);
        await pause(100);
        results[name] = {player: await score(bot, "food"), nextLine: await score("#end", "d") === 1};
      }
      results["scores left"] = Object.fromEntries(await Promise.all([["Copy", "d"], ["Nobody", "food"], ["Named", "food"], ["Stored", "food"], ["Swapped", "d"]]
        .map(async ([holder, objective]) => [`${holder} ${objective}`, await score(holder!, objective!)])));
      const totals: Record<string, number | null> = {};
      for (const line of experience) {
        await run(`experience ${line.replace("@", bot)}`);
        await pause(150);
        totals[line] = await score(bot, "xp");
      }
      results.xp = totals;
      await run("data modify storage probe:seen air set value []");
      await run("fill 6 -60 1 8 -57 4 glass");
      await run("fill 7 -60 2 7 -58 2 water");
      await pause(1500);
      await run("fill 6 -60 1 8 -57 4 air");
      await pause(1500);
      const {air} = (await server.dump({storage: true})).storage!["probe:seen"] as {air: number[]};
      const low = air.indexOf(Math.min(...air)), steps = (values: number[]) => [...new Set(values.slice(1).map((value, i) => value - values[i]!))];
      results.air = {under: steps(air.slice(0, low + 1)), out: steps(air.slice(low))[0], end: air.at(-1)};
      if (client.error) throw client.error;
    });
  } finally { await server.stop(); }
  if (process.env.JE2BE_RECORD) writeFileSync(resultsFile, JSON.stringify(results, null, 1) + "\n");
  expect(results).toEqual(JSON.parse(readFileSync(resultsFile, "utf8")));
}, 120_000);
