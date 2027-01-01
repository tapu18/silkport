import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths, rewriteResources } from "@je2be/bridge";
import { writeInitPack, loadRewriteContext, setupJavaGrammar, javaGrammarSources, fixedJavaVersion } from "@je2be/converter";
import { collectDatapacks } from "../../converter/src/datapacks.ts";
import { startScenarioJava, loadScenarioDatapack } from "../../bridge/src/scenario/datapack.ts";
import { withBot } from "../../../poc/tellraw-click/java-client.ts";
import { clickBot as bot, receivedCommands, triggerClickDatapack, triggerClicks } from "../../bridge/src/scenario/runtime-host/click.ts";

const ids = Object.keys(triggerClicks) as (keyof typeof triggerClicks)[];
/** The translation key of the response to a clicked `trigger`, or to the `list` that follows a click Java may not answer. */
const responseKey = /commands\.trigger\.(?:failed\.(?:unprimed|invalid)|(?:add|set|simple)\.success)|arguments\.objective\.notFound|commands\.list\.players/;
/** What the form's player reads for each of Java's responses. Java tells a used trigger and a never enabled one alike. */
const shown: Record<string, string[]> = {
  "commands.trigger.add.success": [],
  "commands.trigger.failed.unprimed": ["この操作は、まだ有効になっていないか、すでに使用済みです。もう一度有効になってから実行してください。"],
  "commands.trigger.failed.invalid": ["この操作のスコアは trigger 型ではないため、実行できません。"],
  "arguments.objective.notFound": ["この操作のスコアが見つからないため、実行できません。"],
  // Java says nothing when `execute as` runs the trigger: the form keeps its text for other failures.
  none: ["選択した操作を実行できませんでした。"],
};

it("tells the player why a chosen trigger failed, by the same reasons as Java (#884)", async () => {
  await setupJavaGrammar(javaGrammarSources().find(s => s.version === fixedJavaVersion)!);
  const resources = await rewriteResources();
  const rewrite = loadRewriteContext(resources, "snbt");
  const java = await startScenarioJava(triggerClickDatapack);
  const responses: Record<string, string> = {};
  let converted: ReturnType<typeof collectDatapacks>;
  try {
    const run = (command: string) => java.exec(command);
    await run("scoreboard objectives add choice trigger");
    await run("scoreboard objectives add locked trigger");
    await run("scoreboard objectives add plain dummy");
    await loadScenarioDatapack(java, triggerClickDatapack, []);
    await withBot(java, bot, undefined, async client => {
      await run(`tag ${bot} add click_recipient`);
      for (const objective of ["choice", "locked", "plain"]) await run(`scoreboard players set ${bot} ${objective} 0`);
      await run(`scoreboard players enable ${bot} choice`);
      try {
        for (const id of ids) {
          if (id === "wrapped") await run(`op ${bot}`);
          const from = client.messages.length;
          await run(`function probe:offer_${id}`);
          await expect.poll(() => client.messages.slice(from).flatMap(receivedCommands)).toEqual([triggerClicks[id]]);
          client.command(triggerClicks[id].slice(1));
          // Commands are answered in order, so the answer to `list` alone means that the click had none.
          if (id === "wrapped") client.command("list");
          const received = () => client.messages.slice(from).map(m => responseKey.exec(m.toString("utf8"))?.[0]).find(key => key);
          await expect.poll(received, {timeout: 10_000}).toBeDefined().catch(error => {
            throw Error(`${id}: no known response in ${JSON.stringify(client.messages.slice(from).map(m => m.toString("utf8")))}`, {cause: error});
          });
          const key = received()!;
          responses[id] = key === "commands.list.players" ? "none" : key;
        }
      } finally { await run(`deop ${bot}`); }
      converted = collectDatapacks(java.worldDirectory, {mappings: rewrite.mappings, blocksJson: resources.blocksJson});
    });
  } finally { await java.stop(); }
  const golden = new URL("./click-trigger-failures.java.json", import.meta.url);
  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, JSON.stringify({responses}, null, 2) + "\n");
  expect({responses}).toEqual(JSON.parse(readFileSync(golden, "utf8")));

  const dir = mkdtempSync(join(paths.servers, "click-trigger-failures-"));
  try {
    writeInitPack(dir, {datapacks: {schemaVersion: 1, packs: converted!.packs}, nativeCommands: converted!.nativeCommands});
    const pack = join(dir, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), `
import { CommandPermissionLevel, GameMode, Player, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import { RuntimeSession, RuntimeState, deserializeCommandIR } from "./main.js";
import { datapacks } from "./datapacks.js";
import { nativeCommands } from "./data.js";
// Record each message on its way to the real method.
let messages = [];
const send = Player.prototype.sendMessage;
Player.prototype.sendMessage = function (message) { send.call(this, message); messages.push([this.name, message]); };
let started = false;
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:failures" || started) return; started = true;
 try {
  const p = spawnSimulatedPlayer({dimension: world.getDimension("overworld"), x:8.5,y:-59,z:8.5}, "${bot}", GameMode.Survival);
  p.addTag("click_recipient"); p.commandPermissionLevel = CommandPermissionLevel.Any;
  const state = new RuntimeState(), native = new Map(nativeCommands);
  let reply;
  const runtime = new RuntimeSession(state, source => native.has(source) ? {command:native.get(source), completion:"synchronous"} : undefined,
   {clickForm: () => new Promise(resolve => { reply = resolve; })});
  for (const pack of datapacks.packs) for (const [id, lines] of Object.entries(pack.functions)) state.functions.set(id, lines.map(line => {
    const r = deserializeCommandIR(line); if (!r.ok) throw Error(r.diagnostic); return r.document.ir;
  }));
  for (const [objective, criterion] of [["choice", "trigger"], ["locked", "trigger"], ["plain", "dummy"]]) {
   world.scoreboard.addObjective(objective);
   state.scores.addObjective(objective, criterion); state.scores.set(p.name, objective, 0);
  }
  state.scores.setTriggerEnabled(p.name, "choice", true);
  const shown = {};
  for (const id of ${JSON.stringify(ids)}) {
   if (id === "wrapped") p.commandPermissionLevel = CommandPermissionLevel.GameDirectors;
   const name = "probe:offer_" + id;
   reply = undefined;
   runtime.execute({source:"function "+name,context:[],command:{name:"function",nodes:[{kind:"argument",name:"name",parser:"minecraft:function",start:9,end:9+name.length,value:{kind:"resource",id:name,tag:false}}]}});
   await system.waitTicks(2);
   if (!reply) throw Error("no form for " + id);
   messages = [];
   reply({canceled:false, selection:0}); await system.waitTicks(2);
   shown[id] = messages.map(([player, message]) => { if (player !== p.name) throw Error("wrong recipient"); return message; });
  }
  console.warn("FAILURES_RESULT "+JSON.stringify({shown, scores: ["choice","locked","plain"].map(o => state.scores.get(p.name, o))}));
 } catch(e) {console.warn("FAILURES_ERROR "+e+e.stack);}
});
`);
    const bds = await BedrockServer.start({behaviorPacks: [pack]});
    try {
      await bds.exec("tickingarea add 0 -64 0 15 0 15 click_probe");
      bds.console("scriptevent probe:failures run");
      const line = await bds.waitForLog(l => /FAILURES_(RESULT|ERROR)/.test(l), 30_000, "click trigger failures");
      expect(line).not.toContain("FAILURES_ERROR");
      const result = JSON.parse(line.split("FAILURES_RESULT ")[1]!);
      expect(result.shown).toEqual(Object.fromEntries(Object.entries(responses).map(([id, key]) => [id, shown[key]])));
      expect(result.scores).toEqual([3, 0, 0]);
    } finally { await bds.stop(); }
  } finally { rmSync(dir, {recursive: true, force: true}); }
}, 150_000);
