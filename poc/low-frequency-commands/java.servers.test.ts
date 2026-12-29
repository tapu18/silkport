// #388: 使用頻度の低い命令の結果の値（execute store result）と成否を Java 26.3 で記録する。
// JE2BE_LOW_FREQUENCY_RECORD=1 で results.java.json を書き直す（台帳の上書きの根拠）。
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { JavaServer } from "@je2be/bridge";
import { startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";

const file = new URL("./results.java.json", import.meta.url);

it("records the results of the low-frequency commands", async () => {
  const java = await startScenarioJava(undefined, undefined, options => JavaServer.startCarpet(options));
  const results: Record<string, [string, number, number, string][]> = {};
  try {
    const exec = async (command: string) => (await java.exec(command)).trim();
    await exec("scoreboard objectives add r dummy");
    await exec("gamerule spawn_mobs false");
    await exec("gamerule advance_time false");
    await java.spawnFakePlayer("Probe", [8.5, -59, 8.5]);
    for (let i = 0; i < 3; i++) await exec(`summon pig ${2.5 + i * 2} -60 2.5 {Tags:["spread"],NoAI:1b}`);
    await exec('summon zombie 12.5 -60 2.5 {Tags:["z"],NoAI:1b,PersistenceRequired:1b}');
    const score = async (name: string) => Number(/has (-?\d+)/.exec(await exec(`scoreboard players get ${name} r`))?.[1] ?? NaN);
    /** [命令, 成否, 結果の値, メッセージ]。同じ命令を続けて打つことがあるので配列にする。乱数・計測値を含む部分は落とす */
    const record = async (group: string, commands: string[]) => {
      results[group] = [];
      for (const command of commands) {
        await exec("scoreboard players set s r -99");
        await exec("scoreboard players set v r -99");
        const message = await exec(`execute store success score s r store result score v r run ${command}`);
        results[group].push([command, await score("s"), await score("v"), message.replace(/ with an average distance.*| \(too many entities.*|Average time per tick.*/s, "").slice(0, 160)]);
      }
    };
    await record("time", [
      "time set 30000", "time query time", "time query minecraft:day", "time query minecraft:day repetition", "time query minecraft:moon",
      "time set minecraft:noon", "time query time", "time add 100", "time add -100", "time set minecraft:day", "time query time", "time set 30000", "time set minecraft:midnight", "time query time", "time pause", "time pause", "time resume", "time resume", "time rate 2", "time rate 1",
      "time of minecraft:the_end set 5", "time of minecraft:the_end query time", "time of minecraft:overworld query time",
    ]);
    await record("weatherAndDifficulty", ["weather rain", "weather rain 100", "weather clear", "difficulty hard", "difficulty hard", "difficulty", "difficulty easy", "difficulty", "defaultgamemode adventure", "defaultgamemode adventure"]);
    await record("worldborder", [
      "worldborder get", "worldborder set 200", "worldborder set 200", "worldborder get", "worldborder add 100", "worldborder center 10 20", "worldborder center 10 20", "worldborder damage amount 1", "worldborder damage buffer 2",
      "worldborder warning distance 3", "worldborder warning time 40", "worldborder set 59999968",
    ]);
    await record("players", [
      "stopsound Probe", "stopsound Probe master", "stopsound Probe * minecraft:entity.pig.ambient", "stopsound @a[name=nobody]", "msg Probe hi", "msg @a[name=nobody] hi", "me hi", "teammsg hi",
      "enchant Probe sharpness 1", "item replace entity Probe weapon.mainhand with iron_sword", "enchant Probe sharpness 3", "enchant Probe sharpness 3", "enchant Probe sharpness 6", "enchant Probe protection 1", "enchant Probe smite 1",
      "item replace entity @e[tag=z,limit=1] weapon.mainhand with iron_sword", "enchant @e[tag=z] sharpness 1", "enchant @e[tag=spread] sharpness 1",
    ]);
    await record("spreadplayers", [
      "spreadplayers 24 24 3 10 false @e[tag=spread]", "spreadplayers 24 24 0 5 false @e[tag=spread]", "spreadplayers 24 24 5 5 false @e[tag=spread]", "spreadplayers 24 24 0 0.5 false @e[tag=spread]", "spreadplayers 24 24 0 5 false @e[tag=nobody]",
      "spreadplayers 24 24 3 10 under 0 false @e[tag=spread]", "spreadplayers 24 24 3 10 under -64 false @e[tag=spread]",
    ]);
    await record("tick", ["tick query", "tick rate 40", "tick query", "tick rate 20", "tick freeze", "tick freeze", "tick step 2", "tick step stop", "tick unfreeze", "tick unfreeze", "tick sprint stop"]);
    await record("stopwatch", ["stopwatch create a:b", "stopwatch create a:b", "stopwatch restart a:b", "stopwatch query a:none", "stopwatch remove a:b", "stopwatch remove a:b"]);
    await record("others", [
      "swing @e[tag=z]", "swing @e[tag=z] offhand", "swing @e[tag=nobody]", "fillbiome 0 -60 0 15 -57 15 minecraft:desert", "fillbiome 0 -60 0 15 -57 15 minecraft:desert", "locate biome minecraft:plains", "locate poi minecraft:home",
      "place feature minecraft:oak 4 -60 30", "waypoint modify @e[tag=z,limit=1] color red", "waypoint modify Probe color red", "waypoint modify Probe style set minecraft:bowtie", "waypoint modify Probe color reset", "waypoint list",
      "dialog show Probe minecraft:server_links", "dialog clear Probe",
      "posteffect list Probe", "posteffect add Probe minecraft:invert", "posteffect add Probe minecraft:invert", "posteffect list Probe", "posteffect remove Probe minecraft:invert", "posteffect clear Probe",
    ]);
  } finally { await java.stop(); }
  if (process.env.JE2BE_LOW_FREQUENCY_RECORD) writeFileSync(file, `{\n${Object.entries(results).map(([group, rows]) => ` "${group}": [\n${rows.map(row => `  ${JSON.stringify(row)}`).join(",\n")}\n ]`).join(",\n")}\n}\n`);
  expect(results).toEqual(JSON.parse(readFileSync(file, "utf8")));
}, 180_000);
