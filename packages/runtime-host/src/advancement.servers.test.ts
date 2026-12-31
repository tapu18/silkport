import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths } from "@je2be/bridge";
import { loadDatapacks, RuntimeState, executeCommand } from "@je2be/core";
import { fixedJavaVersion, javaGrammarSources, setupJavaGrammar, writeInitPack } from "@je2be/converter";
import { collectDatapacks } from "../../converter/src/datapacks.ts";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { selectorParser } from "../../bridge/src/scenario/entity-nbt-selector.ts";
import { advancementDatapack as datapack, afterRestart, commands, names } from "../../bridge/src/scenario/runtime-host/advancement.ts";
import { javaTicks } from "../../bridge/src/scenario/run.ts";

const objectives = ["reward", "order", "positioned", "completed_tree"];
// Snapshot directed traversal order before the first bulk grant, whose cross-branch order is unspecified.
const scoreCommands = (batch: string[]) => batch.flatMap((command, index) => [
  ...(command === "advancement grant @a everything" && batch[index - 1] !== command
    ? names.map(name => `scoreboard players operation #${name} order = ${name} order`) : []),
  `scoreboard players set #r${index} result 0`,
  `execute store result score #r${index} result run ${command}`,
]);
const golden = new URL("./advancement.java.json", import.meta.url);
const holders = (batch: string[]) => batch.map((_, i) => "#r" + i);
const initial = [
  {objective: "result", scores: []},
  ...objectives.map(objective => ({objective, scores: objective === "order" ? [{participant: "#ten", score: 10}] : []})),
];

it("matches Java advancement commands, selectors and rewards in Node and across a BDS restart", async () => {
  const source = javaGrammarSources().find(source => source.version === fixedJavaVersion)!;
  const grammar = await setupJavaGrammar(source);
  const format = [grammar.packFormat, grammar.packMinor];
  const java = await startScenarioJava(datapack, undefined, JavaServer.startCarpet);
  let packs: ReturnType<typeof collectDatapacks>["packs"];
  const observed: unknown[] = [];
  try {
    // Match the converted registry by filtering out the implicit vanilla advancement resources.
    writeFileSync(join(java.worldDirectory, "datapacks", "je2be-scenario", "pack.mcmeta"), JSON.stringify({
      pack: {description: "advancement comparison", min_format: format, max_format: format},
      filter: {block: [{namespace: "minecraft", path: "advancement/.*"}]},
    }));
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("tick freeze");
    for (const {objective, scores} of initial) {
      await java.exec(`scoreboard objectives add ${objective} dummy`);
      for (const {participant, score} of scores) await java.exec(`scoreboard players set ${participant} ${objective} ${score}`);
    }
    for (const [i, name] of names.entries()) await java.spawnFakePlayer(name, [8.5 + i, 80, 8.5]);
    await java.exec('summon cow 8 80 8 {Tags:["advancement_probe"],NoAI:1b}');
    await javaTicks(java, 2);
    for (const batch of [commands, afterRestart]) {
      for (const command of scoreCommands(batch)) await java.exec(command);
      const scores = (await java.dump({scores: true})).scores!;
      const get = (objective: string, name: string) =>
        scores.find(o => o.objective === objective)?.scores.find(s => s.participant === name)?.score ?? 0;
      observed.push({results: holders(batch).map(h => get("result", h)), rewards: names.map(n => get("reward", n)),
        positioned: names.map(n => get("positioned", n)), order: names.map(n => get("order", "#" + n)),
        completedTree: names.map(n => get("completed_tree", n)), stored: get("completed_tree", "#stored")});
    }
    const converted = collectDatapacks(java.worldDirectory);
    expect(converted.report.diagnostics).toEqual([{
      pack: "je2be-scenario", path: "pack.mcmeta", reason: "pack filter vanilla advancements",
      error: 'バニラの進捗: 遮断ルール [{"namespace":"minecraft","path":"advancement/.*"}]',
    }]);
    packs = converted.packs;
  } finally { await java.stop(); }

  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, JSON.stringify(observed, null, 2) + "\n");
  expect(observed).toEqual(JSON.parse(readFileSync(golden, "utf8")));
  const data = {schemaVersion: 1 as const, packs};
  const parse = selectorParser();
  const players = names.map((name, i) => ({id: name, name, type: "minecraft:player", tags: [],
    position: [8.5 + i, 80, 8.5] as [number, number, number], rotation: [0, 0] as [number, number], dimension: "minecraft:overworld", eyeHeight: 1.62}));
  const cow = {...players[0]!, id: "cow", type: "minecraft:cow", tags: ["advancement_probe"]};
  const node = new RuntimeState({entities: () => [...players, cow], readBlock: () => undefined});
  loadDatapacks(node, data);
  for (const {objective, scores} of initial) {
    node.scores.addObjective(objective);
    for (const {participant, score} of scores) node.scores.set(participant, objective, score);
  }
  for (const [i, batch] of [commands, afterRestart].entries()) {
    for (const command of scoreCommands(batch)) executeCommand(node, parse(command));
    const get = (objective: string, name: string) => node.scores.get(name, objective) ?? 0;
    expect({results: holders(batch).map(h => get("result", h)), rewards: names.map(n => get("reward", n)),
      positioned: names.map(n => get("positioned", n)), order: names.map(n => get("order", "#" + n)),
        completedTree: names.map(n => get("completed_tree", n)), stored: get("completed_tree", "#stored")}).toEqual(observed[i]);
  }

  const dir = mkdtempSync(join(paths.servers, "advancement-"));
  try {
    writeInitPack(dir, {objectives: initial, datapacks: data});
    const pack = join(dir, "behavior_packs", "je2be_init");
    const manifestPath = join(pack, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((module: {type: string}) => module.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts", "probe.js"), `
import { GameMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import { session } from "./main.js";
const names = ${JSON.stringify(names)};
const batches = ${JSON.stringify([commands, afterRestart].map(batch => scoreCommands(batch).map(parse)))};
system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
  if (id !== "je2be:advancement_probe") return;
  try {
    while (!session) await system.waitTicks(1);
    const dimension = world.getDimension("overworld");
    for (let ticks = 0; !dimension.isChunkLoaded({x: 8, y: -59, z: 8}); ticks++) {
      if (ticks === 100) throw Error("advancement probe chunk did not load");
      await system.waitTicks(1);
    }
    names.forEach((name, i) => spawnSimulatedPlayer({dimension, x: 8.5 + i, y: -59, z: 8.5}, name, GameMode.Creative));
    if (Number(message) === 0) dimension.spawnEntity("minecraft:cow", {x: 8, y: -59, z: 8}).addTag("advancement_probe");
    const batch = batches[Number(message)];
    for (const ir of batch) {
      const run = session.execute(ir);
      if (run.status !== "executed" || !run.projection.ok || run.core.status === "unknown") {
        throw Error(ir.source + ": " + JSON.stringify(run));
      }
    }
    const get = (objective, name) => session.state.scores.get(name, objective) ?? 0;
    await system.waitTicks(3);
    console.warn("ADVANCEMENT_RESULT " + JSON.stringify({
      results: batch.filter(ir => ir.source.startsWith("execute store")).map((_, i) => get("result", "#r" + i)),
      rewards: names.map(n => get("reward", n)), positioned: names.map(n => get("positioned", n)), order: names.map(n => get("order", "#" + n)),
        completedTree: names.map(n => get("completed_tree", n)), stored: get("completed_tree", "#stored"),
    }));
  } catch (error) { console.warn("ADVANCEMENT_ERROR " + error + error.stack); }
});
`);
    let server = await BedrockServer.start({behaviorPacks: [pack], tickingArea: false});
    try {
      for (const i of [0, 1]) {
        if (i) server = await server.restart();
        else await server.exec("tickingarea add 0 -60 0 15 -59 15 advancement_probe");
        server.console(`scriptevent je2be:advancement_probe ${i}`);
        const result = await server.waitForLog(line => /ADVANCEMENT_(RESULT|ERROR) /.test(line), 20_000, "advancement probe");
        expect(result).not.toContain("ADVANCEMENT_ERROR");
        expect(JSON.parse(result.split("ADVANCEMENT_RESULT ")[1]!)).toEqual(observed[i]);
      }
    } finally { await server.stop(); }
  } finally { rmSync(dir, {recursive: true, force: true}); }
}, 150_000);
