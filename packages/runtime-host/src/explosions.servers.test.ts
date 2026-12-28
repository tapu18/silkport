import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { INIT_LOG_MARK } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// #1742: where the substitutes of Java's markers, displays, interactions and item frames are after the burst of a wind charge
// and the explosion of a TNT, and inside a stone, in lava and below the world. Both editions run the same function.
const kinds = ["marker", "block_display", "text_display", "item_display", "interaction"];
const centers = {wind: [12, 20], tnt: [48, 20]} as const;
const floor = "fill 0 -61 0 63 -61 63 obsidian";
const place: string[] = [], tags: string[] = [];
const summon = (type: string, at: readonly number[], tag: string, nbt = "") => {
  tags.push(tag);
  place.push(`summon ${type} ${at.map(n => n.toFixed(2)).join(" ")} {Tags:["${tag}"]${nbt}}`);
};
for (const [boom, [cx, cz]] of Object.entries(centers)) {
  for (const [i, kind] of [...kinds, "pig"].entries()) {
    const angle = Math.PI * i / 3;
    summon(kind, [cx + 0.5 + Math.cos(angle) * 1.5, -60, cz + 0.5 + Math.sin(angle) * 1.5], `${boom}_${kind}`);
  }
  const frame = (name: string, dx: number, dz: number, more = "", type = "item_frame") => summon(type, [cx + dx, -60, cz + dz], `${boom}_frame_${name}`, `,Facing:1b${more}`);
  const item = ',Item:{id:"minecraft:diamond",count:1}';
  frame("near", 3, 0, item);
  frame("near_empty", 0, 4);
  // Bedrock's explosion does not break the block of this one.
  frame("far", -6, 0, item, "glow_item_frame");
  frame("out_of_reach", 0, 9, item);
  place.push(`fill ${cx - 1} -60 ${cz - 4} ${cx + 1} -58 ${cz - 4} obsidian`);
  frame("behind_wall", 0, -5, item);
  // Only the entity stands for a frame that shares its block (#1203).
  place.push(`setblock ${cx - 3} -60 ${cz + 3} lever[face=floor]`);
  frame("shared", -3, 3, item);
}
for (const [i, kind] of kinds.entries()) {
  const x = 6 + 8 * i;
  place.push(`fill ${x - 1} -60 44 ${x + 1} -58 46 stone`, `fill ${x - 1} -60 52 ${x + 1} -58 54 stone`, `setblock ${x} -59 53 lava`);
  summon(kind, [x + 0.5, -58.5, 45.5], `stone_${kind}`);
  summon(kind, [x + 0.5, -58.7, 53.5], `lava_${kind}`);
  // Bedrock cannot summon anything below the world.
  summon(kind, [x + 0.5, -60, 58.5], `void_${kind}`);
  place.push(`tp @e[tag=void_${kind}] ${x + 0.5} -100 58.5`);
}
// #1752: Java's flags decide whether an explosion moves or hurts a mannequin. The substitute is always still and unhurt.
const mannequinCenters = {wind: [12, 4], tnt: [48, 4]} as const;
const mannequins: Record<string, number[]> = {};
for (const [boom, [cx, cz]] of Object.entries(mannequinCenters)) {
  for (let i = 0; i < 8; i++) {
    const flags = ["immovable", "NoGravity", "Invulnerable"].filter((_, bit) => i >> bit & 1);
    const angle = Math.PI * i / 4, tag = [boom, "mannequin", ...flags].join("_");
    const at = [cx + 0.5 + Math.cos(angle) * 1.5, -60, cz + 0.5 + Math.sin(angle) * 1.5].map(n => Number(n.toFixed(2)));
    place.push(`summon mannequin ${at.map(n => n.toFixed(2)).join(" ")} {Tags:["${tag}"]${flags.map(flag => `,${flag}:1b`).join("")}}`);
    mannequins[tag] = at;
  }
}
const datapack = {functions: {"probe:place": place}};
type Mannequins = Record<string, {at: number[] | "moved"; health: number} | null>;
/** How far an explosion throws a mannequin is not compared, only that it does. */
const standing = (tag: string, at: number[], health: number) => {
  const now = at.map(round), start = mannequins[tag]!;
  return {at: Math.hypot(...now.map((n, i) => n - start[i]!)) > 0.5 ? "moved" as const : now, health: round(health)};
};
type Observed = Record<string, number[] | null>;
const round = (n: number) => Number(n.toFixed(2)) + 0;
/** The pigs show that the burst and the explosion reached the ring. They walk, so their places are not compared. */
function split(positions: Observed) {
  const moved = (tag: string) => {
    const now = positions[tag], [x, y, z] = place.find(line => line.includes(`"${tag}"`))!.split(" ").slice(2, 5).map(Number) as [number, number, number];
    return !now || Math.hypot(now[0]! - x, now[1]! - y, now[2]! - z) > 0.5;
  };
  const pigs = Object.keys(positions).filter(tag => tag.endsWith("_pig"));
  return {pigsMoved: pigs.every(moved), positions: Object.fromEntries(Object.entries(positions).filter(([tag]) => !pigs.includes(tag)))};
}

it("keeps substitutes in place and breaks frames after explosions as Java does", async () => {
  const java = await startScenarioJava(datapack);
  let expected: {positions: Observed; dropped: Record<string, number>; mannequins: Mannequins};
  try {
    await java.exec("gamerule spawn_mobs false");
    await java.exec(floor);
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("tick unfreeze");
    expect(await java.exec("function probe:place")).toContain("Running function");
    for (const {wind, tnt} of [centers, mannequinCenters]) {
      await java.exec(`summon wind_charge ${wind[0] + 0.5} -58.5 ${wind[1] + 0.5} {Motion:[0.0,-0.5,0.0]}`);
      await java.exec(`summon tnt ${tnt[0] + 0.5} -60 ${tnt[1] + 0.5} {fuse:1}`);
    }
    await java.waitGameTicks(200);
    const positions: Observed = {};
    for (const tag of tags) {
      const found = /\[(.*)\]/.exec(await java.exec(`data get entity @e[tag=${tag},limit=1] Pos`))?.[1];
      positions[tag] = found?.split(",").map(n => round(parseFloat(n))) ?? null;
    }
    const stood: Mannequins = {};
    for (const tag of Object.keys(mannequins)) {
      const read = async (path: string) => /data: (.*)/.exec(await java.exec(`data get entity @e[tag=${tag},limit=1] ${path}`))?.[1];
      const at = await read("Pos"), health = await read("Health");
      stood[tag] = at && health ? standing(tag, at.slice(1, -1).split(",").map(parseFloat), parseFloat(health)) : null;
    }
    const dropped: Record<string, number> = {};
    for (const id of ["item_frame", "glow_item_frame", "diamond"]) {
      const answer = await java.exec(`execute if entity @e[type=item,nbt={Item:{id:"minecraft:${id}"}}]`);
      dropped[id] = Number(/count: (\d+)/i.exec(answer)?.[1] ?? 0);
    }
    const {pigsMoved, ...rest} = split(positions);
    expect(pigsMoved, JSON.stringify(positions)).toBe(true);
    expected = {...rest, dropped, mannequins: stood};
  } finally { await java.stop(); }
  const golden = new URL("./explosions.java.json", import.meta.url);
  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, JSON.stringify(expected, null, 2) + "\n");
  expect(expected).toEqual(JSON.parse(readFileSync(golden, "utf8")));

  const {work, world} = await buildConvertedWorld({description: "", setup: ["gamerule spawn_mobs false", floor], datapack, actions: [], observe: {}}, []);
  let bds: BedrockServer | undefined;
  try {
    const pack = join(world, "behavior_packs/je2be_init");
    writeFileSync(join(pack, "scripts/probe.js"), `
import {system, world} from "@minecraft/server";
import * as main from "./main.js";
const tags = ${JSON.stringify(tags)}, mannequinTags = ${JSON.stringify(Object.keys(mannequins))}, centers = ${JSON.stringify(centers)}, id = "probe:place";
system.afterEvents.scriptEventReceive.subscribe(async event => {
  if (event.id !== "probe:explosions") return;
  try {
    const dim = world.getDimension("overworld");
    const placed = main.session.execute({source: "function " + id, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: 9 + id.length, value: {kind: "resource", id, tag: false}}]}});
    if (placed.status !== "executed") throw Error("place failed " + JSON.stringify(placed));
    await system.waitTicks(5);
    const missing = [...tags, ...mannequinTags].filter(tag => dim.getEntities({tags: [tag]}).length !== 1);
    const spawn = (type, [x, z], y) => dim.spawnEntity(type, {x: x + 0.5, y, z: z + 0.5});
    for (const {wind, tnt} of [centers, ${JSON.stringify(mannequinCenters)}]) {
      spawn("minecraft:wind_charge_projectile", wind, -58.5).applyImpulse({x: 0, y: -0.5, z: 0});
      // The fuse takes 80 ticks.
      spawn("minecraft:tnt", tnt, -60);
    }
    await system.waitTicks(280);
    const positions = Object.fromEntries(tags.map(tag => {
      const entity = dim.getEntities({tags: [tag]})[0], found = entity?.location;
      // The runtime keeps Java's height of what it holds up below the world (#1816).
      if (found) found.y = entity.getDynamicProperty("je2be:above_plate") ?? found.y;
      return [tag, found ? [found.x, found.y, found.z] : null];
    }));
    const mannequins = Object.fromEntries(mannequinTags.map(tag => {
      const found = dim.getEntities({tags: [tag]})[0];
      return [tag, found ? {at: [found.location.x, found.location.y, found.location.z], health: found.getComponent("minecraft:health").currentValue} : null];
    }));
    const dropped = {};
    for (const entity of dim.getEntities({type: "minecraft:item"})) {
      const {typeId, amount} = entity.getComponent("minecraft:item").itemStack;
      dropped[typeId] = (dropped[typeId] ?? 0) + amount;
    }
    // A frame that is left alone keeps its block, and one that broke does not.
    const block = ([x, z], dx, dz) => dim.getBlock({x: x + dx, y: -60, z: z + dz}).typeId;
    const blocks = Object.fromEntries(Object.entries(centers).map(([boom, at]) => [boom, [block(at, 3, 0), block(at, 0, 4), block(at, -6, 0), block(at, 0, 9), block(at, 0, -5)]]));
    console.warn("EXPLOSIONS " + JSON.stringify({missing, positions, mannequins, dropped, blocks}));
  } catch (error) { console.warn("EXPLOSIONS " + JSON.stringify({error: String(error) + error.stack})); }
});
`);
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    bds = await BedrockServer.start({world, worldSettings: "preserve"});
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    bds.console("scriptevent probe:explosions");
    await bds.waitForLog(line => line.includes("EXPLOSIONS {"), 60_000, "explosions");
    const actual = jsonLines<{error?: string; missing: string[]; positions: Observed; mannequins: Record<string, {at: number[]; health: number} | null>; dropped: Record<string, number>; blocks: Record<string, string[]>}>(bds.log, "EXPLOSIONS")[0]!;
    expect(actual.error, bds.log.join("\n")).toBeUndefined();
    expect(actual.missing).toEqual([]);
    const {pigsMoved, positions} = split(Object.fromEntries(Object.entries(actual.positions).map(([tag, at]) => [tag, at && at.map(round)])));
    expect(pigsMoved, JSON.stringify(actual.positions)).toBe(true);
    const {"minecraft:frame": item_frame, "minecraft:glow_frame": glow_item_frame, "minecraft:diamond": diamond} = actual.dropped;
    expect({positions, dropped: {item_frame, glow_item_frame, diamond}})
      .toEqual({positions: expected.positions, dropped: expected.dropped});
    // The substitute stays unhurt where it was, and differs from Java only without these flags.
    const stood: Mannequins = Object.fromEntries(Object.entries(actual.mannequins).map(([tag, found]) => [tag, found && standing(tag, found.at, found.health)]));
    expect(stood).toEqual(Object.fromEntries(Object.entries(mannequins).map(([tag, at]) => [tag, {at, health: 20}])));
    const differs = (tag: string) => !tag.includes("immovable") || tag.startsWith("tnt") && !tag.includes("Invulnerable");
    for (const [tag, java] of Object.entries(expected.mannequins)) {
      if (differs(tag)) expect(java, tag).not.toEqual(stood[tag]);
      else expect(java, tag).toEqual(stood[tag]);
    }
    const frame = "minecraft:frame", glow = "minecraft:glow_frame", air = "minecraft:air";
    expect(actual.blocks).toEqual({wind: [frame, frame, glow, frame, frame], tnt: [air, air, air, frame, air]});
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
});
