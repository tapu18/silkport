import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { INIT_LOG_MARK, JAVA_DEFAULT_HEALTH } from "@je2be/converter";
import { bedrockEntityType } from "@je2be/core";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// #971: every mob keeps its health while Invulnerable is set, saved in the world or summoned, and loses some once it is cleared.
// The ender dragon takes hits by its parts, armor stands break without an event, and mannequins never take damage.
const types = Object.keys(JAVA_DEFAULT_HEALTH).filter(type => !["ender_dragon", "armor_stand", "mannequin"].includes(type) && bedrockEntityType(`minecraft:${type}`));
const floor = "fill 0 -61 0 63 -61 63 obsidian";
const summon = (route: string) => types.map((type, i) =>
  `summon ${type} ${2 + i % 10 * 6}.5 -60 ${(route === "saved" ? 2 : 5) + Math.floor(i / 10) * 7}.5 {Tags:["probe","${route}_${type}"],Invulnerable:1b,PersistenceRequired:1b}`);
const datapack = {functions: {
  "probe:summon": summon("summoned"),
  "probe:hit": ["execute as @e[tag=probe] run damage @s 1 mob_attack"],
  "probe:free": ["execute as @e[tag=probe] run data modify entity @s Invulnerable set value 0b"],
}};
const tags = ["saved", "summoned"].flatMap(route => types.map(type => `${route}_${type}`));
type Healths = Record<string, number | null>;
/** Not compared without the flag: BDS spares a wither that has just been summoned, and one of the two wardens took no hit in Java. */
const sparedAnyway = /_(?:warden|wither)$/;
/** Health before, after a hit with the flag, and after a hit without it. */
const judge = ([before, guarded, freed]: Healths[]) => Object.fromEntries(tags.map(tag => {
  const lost = (from: Healths, to: Healths) => from[tag] == null ? "missing" : (to[tag] ?? 0) < from[tag] ? "hurt" : "kept";
  return [tag, sparedAnyway.test(tag) ? lost(before!, guarded!) : `${lost(before!, guarded!)}, ${lost(guarded!, freed!)}`];
}));
const golden = new URL("./initial-invulnerable.java.json", import.meta.url);

it("keeps every saved and summoned mob with Invulnerable from damage as Java does", async () => {
  const java = await startScenarioJava(datapack);
  let expected: Record<string, string>;
  try {
    for (const command of ["gamerule spawn_mobs false", "gamerule mob_griefing false", floor, ...summon("saved")]) await java.exec(command);
    await loadScenarioDatapack(java, datapack, []);
    const healths = async () => Object.fromEntries((await java.dump({entities: true})).entities!.flatMap(entity =>
      entity.tags.filter(tag => tag !== "probe").map(tag => [tag, (entity.nbt as {Health?: number}).Health ?? null])));
    await java.exec("function probe:summon");
    await java.exec("tick freeze"); // An allay heals the lost 1 within several ticks, before dump() saves the world (#2036).
    const seen = [await healths()];
    for (const step of [["hit"], ["free", "hit"]]) {
      for (const name of step) await java.exec(`function probe:${name}`);
      seen.push(await healths());
    }
    expected = judge(seen);
  } finally { await java.stop(); }
  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, JSON.stringify(expected, null, 2) + "\n");
  // Java 26.3 spares all of them until the flag is cleared.
  for (const [tag, seen] of Object.entries(expected)) expect(seen, tag).toBe(sparedAnyway.test(tag) ? "kept" : "kept, hurt");
  expect(expected).toEqual(JSON.parse(readFileSync(golden, "utf8")));

  const {work, world, report} = await buildConvertedWorld({description: "", setup: ["gamerule spawn_mobs false", "gamerule mob_griefing false", floor, ...summon("saved")], datapack, actions: [], observe: {}}, []);
  let bds: BedrockServer | undefined;
  try {
    expect(report.entities.fields.filter(({field}) => field === "Invulnerable")).toEqual([]);
    const pack = join(world, "behavior_packs/je2be_init"), file = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(join(pack, "scripts/probe.js"), `
import {system, world} from "@minecraft/server";
import * as main from "./main.js";
const run = name => {
  const id = "probe:" + name;
  const result = main.session.execute({source: "function " + id, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: 9 + id.length, value: {kind: "resource", id, tag: false}}]}});
  if (result.status !== "executed") throw Error(id + " failed " + JSON.stringify(result));
};
const healths = () => Object.fromEntries(world.getDimension("overworld").getEntities({tags: ["probe"]}).flatMap(entity =>
  entity.getTags().filter(tag => tag !== "probe").map(tag => [tag, entity.getComponent("minecraft:health")?.currentValue ?? null])));
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:invulnerable") return;
  try {
    run("summon");
    await system.waitTicks(2);
    const seen = [healths()];
    for (const step of [["hit"], ["free", "hit"]]) {
      step.forEach(run);
      seen.push(healths());
      await system.waitTicks(1);
    }
    console.warn("INVULNERABLE " + JSON.stringify({seen}));
  } catch (error) { console.warn("INVULNERABLE " + JSON.stringify({error: String(error) + error.stack})); }
});
`);
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(file, JSON.stringify(manifest));
    bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 63, 63]});
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    bds.console("scriptevent probe:invulnerable");
    await bds.waitForLog(line => line.includes("INVULNERABLE {"), 30_000, "invulnerable mobs");
    const actual = jsonLines<{seen?: Healths[]; error?: string}>(bds.log, "INVULNERABLE")[0]!;
    expect(actual.error, bds.log.join("\n")).toBeUndefined();
    expect(judge(actual.seen!)).toEqual(expected);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 300_000);
