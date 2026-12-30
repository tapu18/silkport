// #1162: an entity that is unloaded, changes its dimension or waits for a restart keeps its scores; one that ends loses them.
// The ticks of each kind of end are compared with Java in scenarios/datapack/score-ended-entities.
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { CommandParser, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";

const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const ir = (line: string) => { const parsed = parser.parse(line); if (!parsed.ok) throw Error(parsed.error.message); return toCommandIR(line, parsed.nodes); };
const kinds = ["armor_stand", "cow", "marker", "item"];
const lines = {
  objective: "scoreboard objectives add v dummy", trigger: "scoreboard objectives add trig trigger",
  ...Object.fromEntries(kinds.map((kind, i) => [`summon ${kind}`, `summon ${kind} ${1032 + i * 2}.5 -59 1032.5 {Tags:["away","${kind}"],NoGravity:1b${kind === "item" ? ',Item:{id:"minecraft:stick",count:1}' : kind === "cow" ? ",NoAI:1b" : ""}}`])),
  score: "scoreboard players set @e[tag=away] v 7", enable: "scoreboard players enable @e[tag=away] trig",
  all: "scoreboard players add * v 0", selected: "execute if entity @e[tag=away,scores={v=7}]",
};
const observer = `
import {system, world} from "@minecraft/server";
import {session} from "./main.js";
const lines = JSON.parse(${JSON.stringify(JSON.stringify(Object.fromEntries(Object.entries(lines).map(([name, line]) => [name, ir(line)])), (_, value) => value instanceof Map ? {map: [...value]} : value))}, (_, value) => Array.isArray(value?.map) ? new Map(value.map) : value);
const wait = ticks => new Promise(resolve => system.runTimeout(resolve, ticks));
const until = async test => { for (let i = 0; i < 400; i++) { if (test()) return; await wait(1); } throw Error("timeout: " + test); };
const run = name => { const {core} = session.execute(lines[name]); return core?.success ? core.result : core?.error ?? "not executed"; };
const dim = () => world.getDimension("overworld"), at = {x: 1032, y: 0, z: 1032};
const away = () => dim().getEntities({tags: ["away"]});
/** The holders of the runtime, those of Bedrock, and the projections that wait for an entity. */
const look = () => { const total = run("all"), {scores} = session.state;
  return {total, runtime: scores.objectives.get("v").size, enabled: scores.triggers.get("trig").size, seen: run("selected"), native: away().map(entity => world.scoreboard.getObjective("v").getScore(entity) ?? null), deferred: session.deferred.size}; };
const out = (kind, row) => console.warn("ENDED_TEST " + JSON.stringify({kind, ...row}));
const add = async () => { dim().runCommand("tickingarea add 1024 0 1024 1055 0 1055 away"); await until(() => dim().isChunkLoaded(at) && dim().isChunkLoaded({x: 1040, y: 0, z: 1032})); };
const leave = async () => { dim().runCommand("tickingarea remove away"); await until(() => [1024, 1040].every(x => [1024, 1040].every(z => !dim().isChunkLoaded({x, y: 0, z}))) && !away().length); };
const steps = {
  async first() {
    run("objective"); run("trigger");
    await add();
    out("summoned", {results: ${JSON.stringify(kinds)}.map(kind => run("summon " + kind)), score: run("score"), enable: run("enable")});
    await wait(2);
    out("placed", look());
    await leave(); await wait(30);
    out("unloaded", look());
    await add(); await until(() => away().length === 4); await wait(5);
    out("back", look());
    // Loaded again as soon as it has left.
    await leave(); await add(); await until(() => away().length === 4); await wait(5);
    out("back at once", look());
    world.getDimension("nether").runCommand("tickingarea add 0 0 0 15 0 15 other");
    await until(() => world.getDimension("nether").isChunkLoaded({x: 8, y: 0, z: 8}));
    const stand = dim().getEntities({type: "minecraft:armor_stand", tags: ["away"]})[0];
    stand.teleport({x: 8, y: 100, z: 8}, {dimension: world.getDimension("nether")});
    await wait(5);
    out("moved", {...look(), there: world.getDimension("nether").getEntities({tags: ["away"]}).map(entity => world.scoreboard.getObjective("v").getScore(entity) ?? null)});
    stand.teleport({x: 1032.5, y: -59, z: 1032.5}, {dimension: dim()});
    await until(() => away().length === 4);
    await wait(2);
    out("returned home", look());
    await leave(); await wait(5);
  },
  async second() {
    out("restarted", look());
    await add(); await until(() => away().length === 4); await wait(5);
    out("returned", look());
    // Removed by neither a command nor a death.
    for (const type of ["je2be:marker", "minecraft:item"]) dim().getEntities({type, tags: ["away"]})[0].remove();
    await wait(1);
    out("removed", look());
    for (const entity of away()) entity.kill();
    await wait(1);
    out("killed", look());
    await wait(25);
    out("gone", look());
  },
};
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "test:ended") return;
  (async () => { while (!session) await wait(1); await steps[message](); out("done", {}); })().catch(error => out("error", {error: String(error) + error.stack}));
});`;

it("keeps the scores of unloaded entities, also over a restart, and drops those of ended ones", async () => {
  const dir = mkdtempSync(join(paths.servers, "entity-ended-")), pack = join(dir, "pack");
  let bds: BedrockServer | undefined;
  try {
    cpSync(new URL("../pack", import.meta.url), pack, {recursive: true});
    mkdirSync(join(pack, "scripts"), {recursive: true});
    writeFileSync(join(pack, "scripts/data.js"), "export const objectives = []; export const entities = []; export const itemIds = [[\"minecraft:stick\", \"minecraft:stick\"]];\n");
    writeFileSync(join(pack, "scripts/storage.js"), "export const storage = [];\n");
    writeFileSync(join(pack, "scripts/datapacks.js"), "export const datapacks = {schemaVersion: 1, packs: []};\n");
    writeFileSync(join(pack, "scripts/observer.js"), observer);
    writeFileSync(join(pack, "manifest.json"), JSON.stringify({format_version: 2,
      header: {name: "ended entities test", description: "#1162", uuid: "5b1f0d5e-0b0c-4a56-9d0b-1f2d6a1c1162", version: [0, 1, 0], min_engine_version: [1, 26, 70]},
      modules: [{type: "data", uuid: "5b1f0d5e-0b0c-4a56-9d0b-1f2d6a1c1163", version: [0, 1, 0]}, {type: "script", language: "javascript", uuid: "5b1f0d5e-0b0c-4a56-9d0b-1f2d6a1c1164", version: [0, 1, 0], entry: "scripts/observer.js"}],
      dependencies: [{module_name: "@minecraft/server-ui", version: "2.0.0"}, {module_name: "@minecraft/server", version: SCRIPT_API_VERSION}]}));
    const measure = async (server: BedrockServer, step: string) => {
      server.console(`scriptevent test:ended ${step}`);
      await server.waitForLog(line => /ENDED_TEST .*"kind":"(?:done|error)"/.test(line), 60_000, step);
      return jsonLines<Record<string, any>>(server.log, "ENDED_TEST");
    };
    bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 31, 31]});
    const rows = await measure(bds, "first");
    bds = await bds.restart();
    rows.push(...await measure(bds, "second"));
    console.log(`ended entities: ${JSON.stringify(rows)}`);
    expect(rows.filter(row => row.kind === "error")).toEqual([]);
    const {summoned, ...looks} = Object.fromEntries(rows.map(({kind, ...row}) => [kind, row]));
    expect(summoned).toEqual({results: [1, 1, 1, 1], score: 28, enable: 4});
    const all = {total: 28, runtime: 4, enabled: 4, seen: 4, native: [7, 7, 7, 7], deferred: 0};
    for (const kind of ["placed", "back", "back at once", "returned home", "returned"]) expect(looks[kind], kind).toEqual(all);
    for (const kind of ["unloaded", "restarted"]) expect(looks[kind], kind).toMatchObject({total: 28, runtime: 4, enabled: 4, native: []});
    expect(looks.moved).toMatchObject({total: 28, runtime: 4, enabled: 4, seen: 4, there: [7], deferred: 0});
    expect(looks.removed).toEqual({total: 14, runtime: 2, enabled: 2, seen: 2, native: [7, 7], deferred: 0});
    // The cow dies for a second.
    expect(looks.killed).toMatchObject({total: 7, runtime: 1, enabled: 1, deferred: 0});
    expect(looks.gone).toMatchObject({runtime: 0, enabled: 0, native: [], deferred: 0});
  } finally {
    await bds?.stop();
    rmSync(dir, {recursive: true, force: true});
  }
});
