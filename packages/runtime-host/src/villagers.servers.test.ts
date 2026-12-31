import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { INIT_LOG_MARK } from "@je2be/converter";
import { villagerClothes, villagerProfessions } from "@je2be/core";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// #1936: every profession and all clothes of villagers that the world saved, a function summoned or a display carries, as the
// families and variants of Bedrock, in the tick of the summon and after a restart. JE2BE_RECORD=1 records Java's VillagerData.
const cases: Record<string, string> = {
  ...Object.fromEntries(villagerProfessions.map((profession, i) => [profession, `VillagerData:{profession:"minecraft:${profession}",type:"minecraft:${villagerClothes[i % 7]}",level:1}`])),
  baby: 'Age:-20000,VillagerData:{profession:"minecraft:none",type:"minecraft:savanna",level:1}',
  no_type: 'VillagerData:{profession:"minecraft:nitwit"}', no_profession: 'VillagerData:{type:"minecraft:swamp"}', empty: "VillagerData:{}",
};
const names = Object.keys(cases), routes = ["saved", "summoned", "ridden"] as const;
const summon = (route: typeof routes[number]) => names.map((name, i) => {
  const at = `${2 + i % 10 * 6}.5 -60 ${3 + routes.indexOf(route) * 14 + Math.floor(i / 10) * 6}.5`, nbt = `Tags:["probe","${route}_${name}"],NoAI:1b,${cases[name]}`;
  return route === "ridden" ? `summon text_display ${at} {Passengers:[{id:"minecraft:villager",${nbt}}]}` : `summon villager ${at} {${nbt}}`;
});
const tags = routes.flatMap(route => names.map(name => `${route}_${name}`));
const datapack = {functions: {"probe:summon": [...summon("summoned"), ...summon("ridden")]}};
type Look = {profession: string; type: string; baby: boolean};
const golden = new URL("./villagers.java.json", import.meta.url);

it("gives saved, summoned and riding villagers the profession and clothes of Java", async () => {
  const setup = ["gamerule spawn_mobs false", "fill 0 -61 0 63 -61 63 stone", ...summon("saved")];
  const java = await startScenarioJava(datapack);
  let expected: Record<string, Look>;
  try {
    for (const command of setup) await java.exec(command);
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("function probe:summon");
    const read = async (tag: string): Promise<Look> => {
      const data = await java.exec(`data get entity @e[tag=${tag},limit=1] VillagerData`), age = await java.exec(`data get entity @e[tag=${tag},limit=1] Age`);
      const id = (key: string) => new RegExp(`${key}: "minecraft:(\\w+)"`).exec(data)?.[1] ?? data;
      return {profession: id("profession"), type: id("type"), baby: /: -\d+$/.test(age.trim())};
    };
    expected = {};
    for (const tag of tags) expected[tag] = await read(tag);
  } finally { await java.stop(); }
  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, "{\n" + Object.entries(expected).map(([tag, look]) => `  ${JSON.stringify(tag)}: ${JSON.stringify(look)}`).join(",\n") + "\n}\n");
  expect(expected).toEqual(JSON.parse(readFileSync(golden, "utf8")));

  const {work, world, report} = await buildConvertedWorld({description: "", setup, datapack, actions: [], observe: {}}, []);
  let bds: BedrockServer | undefined;
  try {
    expect(report.entities.fields.filter(({field}) => field.startsWith("VillagerData"))).toEqual([]);
    const pack = join(world, "behavior_packs/je2be_init"), file = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(join(pack, "scripts/probe.js"), `
import {system, world} from "@minecraft/server";
import * as main from "./main.js";
const summon = () => {
  const result = main.session.execute({source: "function probe:summon", context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: 21, value: {kind: "resource", id: "probe:summon", tag: false}}]}});
  if (result.status !== "executed") throw Error(JSON.stringify(result));
};
const looks = () => world.getDimension("overworld").getEntities({tags: ["probe"]}).map(entity => [entity.getTags().find(tag => tag !== "probe"), {
  type: entity.typeId, families: entity.getComponent("minecraft:type_family").getTypeFamilies(), variant: entity.getComponent("minecraft:variant")?.value,
  clothes: entity.getComponent("minecraft:mark_variant")?.value, baby: !!entity.getComponent("minecraft:is_baby"), rides: !!entity.getComponent("minecraft:riding")}]);
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "probe:villagers") return;
  try {
    if (message === "summon") summon();
    console.warn("VILLAGERS " + JSON.stringify({looks: looks()}));
  } catch (error) { console.warn("VILLAGERS " + JSON.stringify({error: String(error) + error.stack})); }
});
`);
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(file, JSON.stringify(manifest));
    type Seen = {type: string; families: string[]; variant?: number; clothes: number; baby: boolean; rides: boolean};
    const observe = async (step: string) => {
      const from = bds!.log.length;
      bds!.console(`scriptevent probe:villagers ${step}`);
      await expect.poll(() => bds!.log.slice(from).some(line => line.includes("VILLAGERS {")), {timeout: 20_000}).toBe(true);
      const {looks, error} = jsonLines<{looks?: [string, Seen][]; error?: string}>(bds!.log, "VILLAGERS", from)[0]!;
      expect(error).toBeUndefined();
      return looks!;
    };
    const family = (profession: string) => ({none: "unskilled", mason: "stone_mason"})[profession] ?? profession;
    const check = (looks: [string, Seen][], step: string) => {
      expect(looks.map(([tag]) => tag).sort(), step).toEqual([...tags].sort());
      for (const [tag, seen] of looks) {
        const {profession, type, baby} = expected[tag]!;
        expect(seen, `${step} ${tag}`).toMatchObject({type: "minecraft:villager_v2", clothes: villagerClothes.indexOf(type as "plains"), baby});
        if (baby) continue;
        expect(seen.families, `${step} ${tag}`).toContain(family(profession));
        expect(seen.variant, `${step} ${tag}`).toBe(villagerProfessions.indexOf(profession as "none"));
      }
    };
    bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 63, 63]});
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    check(await observe("summon"), "same tick");
    await expect.poll(async () => (await observe("look")).filter(([, {rides}]) => rides).map(([tag]) => tag).sort(), {timeout: 10_000}).toEqual(tags.filter(tag => tag.startsWith("ridden_")).sort());
    bds = await bds.restart();
    await expect.poll(async () => (await observe("look")).length, {timeout: 20_000, interval: 500}).toBe(tags.length);
    check(await observe("look"), "after the restart");
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 300_000);
