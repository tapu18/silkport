import { rmSync } from "node:fs";
import { expect, it } from "vitest";
import { BedrockServer, verifyReuse } from "@je2be/bridge";
import { INIT_LOG_MARK } from "@je2be/converter";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// tick の終わりにまとめて書く marker・interaction の data（#1858）が、同じ tick の中の移動・置き換え・消滅の後と、途中で止まった tick と再起動の後に、
// すぐ書いていたときと同じ値で残ること。止まった tick では、スコアと storage は前の tick に戻り、data は止まるまでの値が残る。

const types = ["marker", "interaction"];
const each = (line: (type: string) => string) => types.map(line);
const functions: Record<string, string[]> = {
  "t:tick": ["scoreboard players add #t n 1", "execute if score #t n matches 20 as @e[tag=keep] at @s run function t:write", "execute if score #t n matches 25 as @e[tag=old] at @s run function t:swap",
    "execute if score #t n matches 40.. unless data entity @e[type=marker,tag=keep,limit=1] data.stopped run function t:stop", "function t:look"],
  "t:write": ["data modify entity @s data.a set value 1", "data modify entity @s data.a set value 2", "data modify entity @s data.b set from entity @s data.a", "data modify entity @s data.a set value 3",
    "tp @s ~ ~ ~", "data modify entity @s data.a set value 4", "tag @s add written"],
  // The killed entity still runs the last line.
  "t:swap": ["data modify entity @s data.a set value 7", ...each(type => `execute if entity @s[type=${type}] run summon ${type} ~ ~ ~ {Tags:["new","fresh"],data:{a:6}}`),
    "data modify entity @e[tag=fresh,limit=1] data set from entity @s data", "tag @e[tag=fresh] remove fresh", "kill @s", "data modify entity @s data.a set value 8"],
  "t:stop": ["execute as @e[tag=keep] run data modify entity @s data.stopped set value 0", "execute as @e[tag=keep] run data modify entity @s data.stopped set value 1",
    "scoreboard players set #score n 2", "data modify storage t:o v set value 2", "function t:forever"],
  "t:forever": ["function t:forever"],
  "t:look": [
    ...each(type => `execute store result score #a_${type} n run data get entity @e[type=${type},tag=keep,limit=1] data.a`),
    ...each(type => `execute store result score #b_${type} n run data get entity @e[type=${type},tag=keep,limit=1] data.b`),
    ...each(type => `execute store result score #new_${type} n run data get entity @e[type=${type},tag=new,limit=1] data.a`),
    ...each(type => `execute store result score #stopped_${type} n run data get entity @e[type=${type},tag=keep,limit=1] data.stopped`),
    "execute store result score #old n if entity @e[tag=old]", "execute store result score #storage n run data get storage t:o v", "scoreboard players add #looks n 1"],
};
const both = (name: string, value: number) => types.map(type => [`#${name}_${type}`, value] as const);

it.each([true, false])("leaves the data of the last write after a move, a replacement, a kill, a tick that stopped and a restart (closures: %s)", async closures => {
  const converted = await buildConvertedWorld({
    id: "test/kept-data", description: "kept data", actions: [], observe: {},
    setup: ["scoreboard objectives add n dummy", "scoreboard players set #score n 1", "data modify storage t:o v set value 1",
      ...types.flatMap((type, i) => ["keep", "old"].map((tag, j) => `summon ${type} ${4 + 2 * i} -60 ${4 + 2 * j} {Tags:["${tag}"],data:{a:0}}`))],
    datapack: { functions, functionTags: { "minecraft:tick": { values: ["t:tick"] } } },
  }, []);
  let bds = await BedrockServer.start({ world: converted.world, worldSettings: "preserve", closures, verifyReuse: verifyReuse() });
  try {
    const scores = async (when: string, rows: readonly (readonly [string, number])[]) => {
      for (const [name, value] of rows) expect((await bds.exec(`scoreboard players test ${name} n ${value} ${value}`)).result?.successCount, `${when}: ${name} is ${value}`).toBe(1);
    };
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    await bds.waitForLog(line => line.includes("tick stopped"), 30_000, "stopped tick");
    const left = [...both("a", 4), ...both("b", 2), ...both("new", 7), ["#old", 0], ["#score", 1], ["#storage", 1]] as const;
    bds = await bds.restart();
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    // The clock goes on from the tick before, and does not stop again: `data.stopped` is there.
    await expect.poll(async () => (await bds.exec("scoreboard players test #t n 60 *")).result?.successCount, { timeout: 30_000 }).toBe(1);
    await scores("after the restart", [...left, ...both("stopped", 1)]);
    expect(bds.log.filter(line => /tick stopped|STORE_FAILED/.test(line))).toEqual([]);
  } finally {
    await bds.stop();
    rmSync(converted.work, { recursive: true, force: true });
  }
});
