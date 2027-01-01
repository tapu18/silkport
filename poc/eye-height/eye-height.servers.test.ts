import { fixedJavaVersion } from "@je2be/converter";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, jsonLines, paths } from "@je2be/bridge";
import { bedrockEntityType, UNSUMMONABLE } from "@je2be/core";
import { createSpawnedPlayerPack } from "../../packages/bridge/src/simulated-player.ts";
import { scenarioJavaVersion } from "../../packages/bridge/src/scenario/java-version.ts";

// #801. JE2BE_EYE_RECORD=1 measures and rewrites the recorded heights and angles. JE2BE_EYE_VERSIONS lists the Java versions
// (default: the fixed one). Skipped otherwise: the scenario datapack/facing-eyes covers what the product does with them.
const here = dirname(fileURLToPath(import.meta.url));
const measure = it.skipIf(process.env.JE2BE_EYE_RECORD !== "1");
const versions = (process.env.JE2BE_EYE_VERSIONS ?? "26.3").split(",");
const skipped = new Set(["player", "ender_dragon", "lightning_bolt", "fishing_bobber"].map(id => `minecraft:${id}`));
const types = () => [...Object.keys(JSON.parse(readFileSync(join(dirname(paths.blocksReport), "registries.json"), "utf8"))["minecraft:entity_type"].entries), "minecraft:boat", "minecraft:chest_boat"]
  .filter(id => !skipped.has(id)).sort();

/** The states that may change the size of a type. */
const states: Record<string, Record<string, string>> = {
  "minecraft:armor_stand": { small: "Small:1b", marker: "Marker:1b", small_marker: "Small:1b,Marker:1b" },
  "minecraft:slime": { size0: "Size:0", size1: "Size:1", size3: "Size:3" },
  "minecraft:magma_cube": { size0: "Size:0", size1: "Size:1", size3: "Size:3" },
  "minecraft:sulfur_cube": { size0: "Size:0", size1: "Size:1", size3: "Size:3" },
  "minecraft:phantom": { size0: "size:0", size4: "size:4", Size4: "Size:4" },
  "minecraft:pufferfish": { puff0: "PuffState:0", puff1: "PuffState:1", puff2: "PuffState:2" },
  "minecraft:salmon": { small: 'type:"small"', large: 'type:"large"' },
  "minecraft:camel": { sitting: "LastPoseTick:-1L" },
  "minecraft:wolf": { sitting: "Sitting:1b" }, "minecraft:cat": { sitting: "Sitting:1b" }, "minecraft:fox": { sitting: "Sitting:1b", sleeping: "Sleeping:1b" },
  "minecraft:item": { item: 'Item:{id:"minecraft:stone",Count:1b,count:1}' },
  "minecraft:area_effect_cloud": { radius1: "Radius:1f" },
};
const common = "NoAI:1b,NoGravity:1b,Silent:1b,PersistenceRequired:1b";

measure.each(versions)("reads Java's eye heights and facing angles in %s", async version => {
  const java = await JavaServer.start(version === fixedJavaVersion ? {} : { runtime: (await scenarioJavaVersion({ version }))!.runtime });
  try {
    for (const command of ["difficulty hard", "tick freeze"]) await java.exec(command);
    const heights: Record<string, Record<string, number>> = {};
    let n = 0;
    for (const id of types()) for (const [state, nbt] of Object.entries({ adult: "", baby: "Age:-24000,IsBaby:1b", ...states[id] })) {
      const tag = `e${n++}`, x = (n % 30) * 2 + 1.5, z = (Math.floor(n / 30) % 30) * 2 + 1.5;
      const made = await java.exec(`summon ${id} ${x} 100 ${z} {${common},Tags:["${tag}"]${nbt && "," + nbt}}`);
      if (!/^Summoned/.test(made)) { if (state === "adult" && !/Can't find element|Unknown/.test(made)) console.log(`${version} ${id}: ${made}`); continue; }
      await java.exec(`execute as @e[tag=${tag},limit=1] at @s anchored eyes positioned ^ ^ ^ run summon marker ~ ~ ~ {Tags:["m${tag}"]}`);
      const y = /: (-?[\d.E-]+)d/.exec(await java.exec(`data get entity @e[tag=m${tag},limit=1] Pos[1]`));
      const own = /: (-?[\d.E-]+)d/.exec(await java.exec(`data get entity @e[tag=${tag},limit=1] Pos[1]`));
      if (!y || !own) { console.log(`${version} ${id} ${state}: no height`); continue; }
      (heights[id] ??= {})[state] = Number(Math.fround(Number(y[1]) - Number(own[1])).toFixed(6));
      if (state !== "adult" && state !== "item" && heights[id]!.adult === heights[id]![state]) delete heights[id]![state];
    }
    // A fixed generator, so that a new record can be compared.
    let seed = 801;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const angles: number[][] = [];
    for (let i = 0; i < 400; i++) {
      const scale = [0.3, 2, 10, 40][i % 4]!, round = (value: number) => i % 3 ? Number(value.toFixed(3)) : Math.round(value * 2) / 2;
      const from = [round(20 + random() * 4), round(70 + random() * 4), round(20 + random() * 4)];
      const to = i < 40 ? from.map((value, axis) => value + [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1], [1, 0, 1], [0, 0, 0], [3, 2, 1], [1, 5, 3]][i >> 2 & 7]![axis]! * (i & 1 ? -1 : 1) * (i & 2 && axis === 2 ? -1 : 1))
        : from.map(value => round(value + (random() - 0.5) * scale));
      const text = (values: number[]) => values.map(value => value.toFixed(3)).join(" ");
      const [a, b] = [from, to].map(values => text(values!));
      // A new marker each time: Java turns an entity from the angle it had, which adds rounding.
      await java.exec(`summon marker ${a} {Tags:["a${i}"]}`);
      await java.exec(`execute positioned ${a} facing ${b} run tp @e[tag=a${i},limit=1] ~ ~ ~ ~ ~`);
      const read = /\[(-?[\d.E-]+)f, (-?[\d.E-]+)f\]/.exec(await java.exec(`data get entity @e[tag=a${i},limit=1] Rotation`));
      angles.push([...a!.split(" "), ...b!.split(" "), read![1]!, read![2]!].map(Number));
    }
    // The angles are the same in every version, so keep one copy.
    if (version !== "26.3") expect(angles).toEqual(JSON.parse(readFileSync(join(here, "java-26.3.json"), "utf8")).angles);
    writeFileSync(join(here, `java-${version}.json`), JSON.stringify(version === "26.3" ? { heights, angles } : { heights }).replace(/("minecraft:|\[-?\d)/g, "\n$1") + "\n");
    expect(Object.keys(heights).length).toBeGreaterThan(80);
  } finally { await java.stop(); }
}, 300_000);

measure("reads the head locations of Bedrock", async () => {
  const names = [...new Set(types().filter(id => !UNSUMMONABLE.has(id)).map(id => bedrockEntityType(id)).filter((id): id is string => !!id).map(id => id.replace(/^minecraft:/, "")).filter(id => !id.includes(":")))].sort();
  const pack = mkdtempSync(join(tmpdir(), "je2be-eyes-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({ entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/server"], define: { TYPES: JSON.stringify(names) } });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true });
    try {
      bds.console("difficulty hard");
      bds.console("gamerule domobspawning false");
      bds.console("scriptevent probe:eyes");
      await bds.waitForLog(line => line.includes("EYE_DONE") || line.includes("EYE_ERROR"), 120_000, "eyes");
    } finally { await bds.stop(); }
    expect(bds.log.filter(line => line.includes("EYE_ERROR"))).toEqual([]);
    writeFileSync(join(here, "bedrock.json"), "[\n" + jsonLines<Record<string, unknown>>(bds.log, "EYE_ROW").map(row => JSON.stringify(row)).join(",\n") + "\n]\n");
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 300_000);

measure("reads the eyes of a player in each pose in Java", async () => {
  const java = await JavaServer.startCarpet();
  try {
    await java.spawnFakePlayer("Eyes", [8.5, -60, 8.5]);
    const poses: Record<string, number> = {};
    const read = async (pose: string) => {
      await java.waitGameTicks(5);
      await java.exec(`execute as Eyes at @s anchored eyes positioned ^ ^ ^ run summon marker ~ ~ ~ {Tags:["${pose}"]}`);
      const y = async (target: string) => Number(/: (-?[\d.E-]+)d/.exec(await java.exec(`data get entity ${target} Pos[1]`))![1]);
      // A gliding player falls between two commands, so ask for the distance in one.
      await java.exec(`execute as Eyes at @s run summon marker ~ ~ ~ {Tags:["feet_${pose}"]}`);
      poses[pose] = Number((await y(`@e[tag=${pose},limit=1]`) - await y(`@e[tag=feet_${pose},limit=1]`)).toFixed(6));
    };
    await java.exec("gamemode survival Eyes");
    await read("standing");
    await java.exec("player Eyes sneak"); await read("sneaking");
    await java.exec("gamemode creative Eyes"); await read("sneaking_creative"); await java.exec("gamemode survival Eyes");
    await java.exec("player Eyes unsneak");
    await java.exec("setblock 8 -59 8 stone"); await read("crawling");
    await java.exec("setblock 8 -59 8 air");
    await java.exec("time set 18000");
    await java.exec("setblock 10 -60 8 red_bed[part=foot,facing=east]"); await java.exec("setblock 11 -60 8 red_bed[part=head,facing=east]");
    await java.rightClickFakePlayer("Eyes", [10.5, -59.5, 8.5]); await read("sleeping");
    writeFileSync(join(here, "java-player.json"), JSON.stringify(poses, null, 1) + "\n");
  } finally { await java.stop(); }
}, 120_000);

measure("reads the head of a simulated player in each pose in Bedrock", async () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-eye-player-")), pack = join(root, "pack");
  try {
    createSpawnedPlayerPack(pack, "Eyes", { x: 8.5, y: -60, z: 8.5 }, "Survival");
    appendFileSync(join(pack, "scripts/main.js"), `
system.afterEvents.scriptEventReceive.subscribe(async ({ id }) => {
  if (id !== "probe:player") return;
  const poses = {}, read = async pose => {
    await system.waitTicks(10);
    poses[pose] = {head: Number((player.getHeadLocation().y - player.location.y).toFixed(4)), sneaking: player.isSneaking, swimming: player.isSwimming, sleeping: player.isSleeping, flying: player.isFlying, gliding: player.isGliding};
  };
  try {
    await read("standing");
    player.isSneaking = true; await read("sneaking"); player.isSneaking = false;
    player.swim(); await read("crawling"); player.stopSwimming();
    world.setTimeOfDay(18000);
    player.runCommand("setblock 10 -60 8 bed");
    player.interactWithBlock({x: 10, y: -60, z: 8}); await read("sleeping");
  } catch (error) { poses.error = String(error); }
  console.log("EYE_PLAYER " + JSON.stringify(poses));
});
`);
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true });
    try {
      await bds.waitForLog(line => line.includes("JE2BE_SIMULATED_PLAYER_READY"), 60_000, "player");
      bds.console("scriptevent probe:player");
      await bds.waitForLog(line => line.includes("EYE_PLAYER"), 60_000, "poses");
    } finally { await bds.stop(); }
    writeFileSync(join(here, "bedrock-player.json"), JSON.stringify(jsonLines(bds.log, "EYE_PLAYER")[0], null, 1) + "\n");
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 120_000);
