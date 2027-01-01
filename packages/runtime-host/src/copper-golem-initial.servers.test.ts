import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { INIT_LOG_MARK } from "@je2be/converter";
import type { NbtCompound } from "@je2be/core";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { editActors } from "../../converter/src/bedrock-db.ts";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// #1188: the oxidation and the wax of copper golems that the world saved, a function summoned or a display carries, against
// Java's own values, in the tick of the summon and after a restart. JE2BE_RECORD=1 records Java's values.
const states = ["unaffected", "exposed", "weathered", "oxidized"];
const cases: Record<string, string> = {
  none: "", ...Object.fromEntries(states.flatMap(state => [[state, `,weather_state:"${state}"`], [`${state}_waxed`, `,weather_state:"${state}",next_weather_age:-2L`]])),
  unknown: ',weather_state:"rusty"', waxed_int: ",next_weather_age:-2",
};
const names = Object.keys(cases), routes = ["saved", "summoned", "ridden"] as const;
// The feet are in a slab, so an oxidized golem does not change into a statue while it is watched (#1292).
const at = (route: typeof routes[number], i: number) => [2 + i * 4, 3 + routes.indexOf(route) * 6] as const;
const summon = (route: typeof routes[number]) => names.map((name, i) => {
  const [x, z] = at(route, i), nbt = `Tags:["probe","${route}_${name}"],NoAI:1b${cases[name]}`, pos = `${x}.5 -59.5 ${z}.5`;
  return route === "ridden" ? `summon text_display ${pos} {Passengers:[{id:"minecraft:copper_golem",${nbt}}]}` : `summon copper_golem ${pos} {${nbt}}`;
});
const tags = routes.flatMap(route => names.map(name => `${route}_${name}`));
// On the floor: only the golems without wax change.
const statues = 8;
const floor = ["saved", "summoned"].map((route, r) => [false, true].flatMap((waxed, w) => Array.from({length: statues}, (_, n) =>
  `summon copper_golem ${3 + n * 4}.5 -60 ${30 + (r * 2 + w) * 4}.5 {Tags:["floor","${route}_${waxed ? "kept" : "turned"}"],NoAI:1b,weather_state:"oxidized"${waxed ? ",next_weather_age:-2L" : ""}}`)));
// A function reads what it has just summoned, and oxidizes a golem that it has just summoned with wax.
const read = names.map(name => `execute as @e[tag=summoned_${name}] if data entity @s {weather_state:"${states.find(state => name.startsWith(state)) ?? "unaffected"}"} run tag @s add read`);
const datapack = {functions: {"probe:summon": [...summon("summoned"), ...summon("ridden"), ...read, `data modify entity @e[tag=summoned_waxed_int,limit=1] weather_state set value "oxidized"`], "probe:floor": floor[1]!}};
type Look = {weather: string; waxed: boolean};
const golden = new URL("./copper-golem-initial.java.json", import.meta.url);

it("gives saved, summoned and riding copper golems the oxidation and wax of Java", async () => {
  const setup = ["gamerule spawn_mobs false", "fill 0 -61 0 63 -61 63 stone",
    ...routes.slice(0, 2).flatMap(route => names.map((_, i) => `setblock ${at(route, i)[0]} -60 ${at(route, i)[1]} stone_slab`)),
    ...routes.slice(2).flatMap(route => names.map((_, i) => `fill ${at(route, i)[0]} -60 ${at(route, i)[1]} ${at(route, i)[0]} -57 ${at(route, i)[1]} light`)), ...summon("saved")];
  const java = await startScenarioJava(datapack);
  let expected: Record<string, Look>;
  try {
    await java.exec("tick freeze");
    for (const command of setup) await java.exec(command);
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("function probe:summon");
    const look = async (tag: string): Promise<Look> => {
      const weather = await java.exec(`data get entity @e[tag=${tag},limit=1] weather_state`), age = await java.exec(`data get entity @e[tag=${tag},limit=1] next_weather_age`);
      return {weather: /: "(\w+)"$/.exec(weather.trim())?.[1] ?? weather, waxed: /: -2L$/.test(age.trim())};
    };
    expected = {};
    for (const tag of tags) expected[tag] = await look(tag);
    expect(await java.exec("execute if entity @e[tag=read]")).toContain(`Count: ${names.length}`);
  } finally { await java.stop(); }
  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, "{\n" + Object.entries(expected).map(([tag, look]) => `  ${JSON.stringify(tag)}: ${JSON.stringify(look)}`).join(",\n") + "\n}\n");
  expect(expected).toEqual(JSON.parse(readFileSync(golden, "utf8")));

  const {work, world, report} = await buildConvertedWorld({description: "", setup: [...setup, ...floor[0]!], datapack, actions: [], observe: {}}, []);
  let bds: BedrockServer | undefined;
  try {
    expect(report.entities.fields.filter(({type}) => type === "minecraft:copper_golem")).toEqual([]);
    const pack = join(world, "behavior_packs/je2be_init"), file = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(join(pack, "scripts/probe.js"), `
import {system, world} from "@minecraft/server";
import * as main from "./main.js";
const call = id => {
  const source = "function " + id;
  const result = main.session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: source.length, value: {kind: "resource", id, tag: false}}]}});
  if (result.status !== "executed") throw Error(JSON.stringify(result));
};
const dim = () => world.getDimension("overworld");
const count = tag => dim().getEntities({tags: [tag]}).length;
const looks = () => dim().getEntities({tags: ["probe"]}).map(entity => [entity.getTags().find(tag => tag !== "probe" && tag !== "read"), {
  level: entity.getProperty("minecraft:oxidation_level"), waxed: entity.getProperty("minecraft:is_waxed"), rides: !!entity.getComponent("minecraft:riding")}]);
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "probe:golems") return;
  (async () => {
    if (message === "summon") { call("probe:summon"); await system.waitTicks(2); }
    if (message === "floor") {
      call("probe:floor");
      // All of 114 golems changed within 793 ticks (#1136).
      for (let i = 0; i < 2400 && count("saved_turned") + count("summoned_turned"); i++) await system.waitTicks(1);
    }
    console.warn("GOLEMS " + JSON.stringify({looks: looks(), counts: Object.fromEntries(["read", "saved_turned", "saved_kept", "summoned_turned", "summoned_kept"].map(tag => [tag, count(tag)]))}));
  })().catch(error => console.warn("GOLEMS " + JSON.stringify({error: String(error) + error.stack})));
});
`);
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(file, JSON.stringify(manifest));
    type Seen = {level: string; waxed: boolean; rides: boolean};
    const observe = async (step: string, timeout = 20_000) => {
      const from = bds!.log.length;
      bds!.console(`scriptevent probe:golems ${step}`);
      await expect.poll(() => bds!.log.slice(from).some(line => line.includes("GOLEMS {")), {timeout}).toBe(true);
      const {error, ...seen} = jsonLines<{looks: [string, Seen][]; counts: Record<string, number>; error?: string}>(bds!.log, "GOLEMS", from)[0]!;
      expect(error).toBeUndefined();
      return seen;
    };
    const check = (looks: [string, Seen][], step: string) => {
      expect(looks.map(([tag]) => tag).sort(), step).toEqual([...tags].sort());
      for (const [tag, {level, waxed}] of looks) expect({weather: level === "unoxidized" ? "unaffected" : level, waxed}, `${step} ${tag}`).toEqual(expected[tag]);
    };
    bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 63, 63]});
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    const first = await observe("summon");
    check(first.looks, "after the summon");
    expect(first.counts.read).toBe(names.length);
    expect((await observe("floor", 180_000)).counts).toEqual({read: names.length, saved_turned: 0, saved_kept: statues, summoned_turned: 0, summoned_kept: statues});
    bds = await bds.restart();
    await expect.poll(async () => (await observe("look")).looks.length, {timeout: 20_000, interval: 500}).toBe(tags.length);
    check((await observe("look")).looks, "after the restart");
    // The timer to the next stage takes 7 hours, so the saved component groups show whether a golem has it.
    await bds.stop();
    bds = undefined;
    const groups: Record<string, string[]> = {};
    const unread = editActors(join(paths.bedrockServer, "worlds/je2be-test/db"), tags.map(tag => {
      const route = routes.find(route => tag.startsWith(route + "_"))!, [x, z] = at(route, names.indexOf(tag.slice(route.length + 1)));
      return {dimension: "minecraft:overworld", pos: [x, -60, z] as [number, number, number],
        matches: (actor: NbtCompound) => { const list = actor.value.get("Tags"); return list?.type === "list" && list.value.some(({value}) => value === tag); },
        apply: (actor: NbtCompound) => { const list = actor.value.get("definitions"); groups[tag] = list?.type === "list" ? list.value.map(({value}) => String(value)).filter(value => /^\+minecraft:(copper_oxidizing|becoming_statue)$/.test(value)) : ["none"]; }};
    }));
    expect(unread).toEqual([]);
    for (const tag of tags) expect(groups[tag], tag).toEqual(expected[tag]!.waxed ? []
      : expected[tag]!.weather === "oxidized" ? expect.arrayContaining(["+minecraft:becoming_statue"]) : ["+minecraft:copper_oxidizing"]);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 420_000);
