import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BedrockServer, paths } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";
import { CommandParser, serializeCommandIR, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { beforeAll, expect, it } from "vitest";
import { jsonLines, waitForLog } from "../../bridge/src/poc-kit.ts";

// Inside a tick a summoned marker waits for its spawn (#1877). Outside of one it is an entity at once, so the same lines give the
// answers to compare with. `real` counts the entities that Bedrock has.

/** Each line is a step, and after each one everything that the runtime tells about the markers is compared. */
const compared = [
  'summon marker 5.1 100.3 5.7 {Tags:["t","a","10","2"],data:{x:3},Rotation:[190.1f,20.2f],CustomName:"first"}',
  'summon marker 6.5 -12.25 5.5 {Tags:["t","b"],OnGround:1b,UUID:[I;1877,1,2,3]}',
  'summon marker 7.9 310.1 5.5 {Tags:["t"],Rotation:[-1000.3f,-95f]}',
  "summon marker 6.5 100 5.5 {UUID:[I;1877,1,2,3]}",
  "execute as @e[tag=t] run data get entity @s",
  "tag @e[tag=b] add c",
  "tag @e[tag=t] remove 10",
  "tag @e[tag=t] add 10",
  "scoreboard players set @e[tag=t] o 4",
  "scoreboard players add @e[tag=a] o 3",
  "execute as @e[tag=t,scores={o=7}] run tag @s add seven",
  "data modify entity @e[tag=a,limit=1] data.y set from entity @e[tag=a,limit=1] Pos[0]",
  'data merge entity @e[tag=b,limit=1] {CustomName:"second",data:{z:"あ"},Tags:["b","t","merged"]}',
  "execute store result entity @e[tag=a,limit=1] data.s short 1.5 run data get entity @e[tag=a,limit=1] data.x",
  "tp @e[tag=a] 9.123456789 101.7 3.3",
  "execute as @e[tag=t] at @s run tp @s ^ ^0.1 ^2.3",
  "execute as @e[tag=a] at @s run tp @s ~ ~ ~ 270 95",
  "execute as @e[tag=b] at @s facing entity @e[tag=a] feet run tp @s ^ ^ ^0.7 ~ ~",
  "data modify entity @e[tag=a,limit=1] Pos[1] set value 80.1d",
  "data modify entity @e[tag=a,limit=1] Rotation set value [359.9f,100f]",
  "data modify entity @e[tag=b,limit=1] OnGround set value 1b",
  "execute if entity @e[tag=t,x=0,y=0,z=0,dx=15,dy=200,dz=15]",
  "execute if entity @e[tag=t,nbt={data:{x:3}},distance=..500]",
  "execute as @e[tag=t] on vehicle run tag @s add never",
  "tag @e[tag=merged] remove merged",
  "summon marker 3000.5 100 3000.5 {Tags:[\"t\"]}",
  "summon marker 5.5 400 5.5 {Tags:[\"t\"]}",
  "kill @e[tag=b]",
  "summon marker 6.5 100 5.5 {UUID:[I;1877,1,2,3],Tags:[\"t\",\"again\"]}",
  "kill @e[tag=t]",
];
/** Run in one tick. The number is of the entities there must be after the step. */
const shown: readonly (readonly [line: string, real: number])[] = [
  ['summon marker 5.5 100 5.5 {Tags:["s","s1"],data:{n:1},Rotation:[90f,0f],CustomName:"kept"}', 0],
  ["scoreboard players set @e[tag=s1] o 5", 0],
  // Nothing rides it, and it rides nothing.
  ["execute as @e[tag=s1] on passengers run tag @s add never", 0],
  ["execute as @e[tag=s1] on vehicle run tag @s add never", 0],
  ['summon marker 6.5 100 5.5 {Tags:["s","s2","dead"]}', 0],
  ["kill @e[tag=dead]", 0],
  // Bedrock selects.
  ["effect give @e[tag=s1] slowness 5", 1],
  ['summon marker 7.5 100 5.5 {Tags:["s","s3"]}', 1],
  // Needs nothing of the marker, and then needs it as the executor.
  ["execute as @e[tag=s3] at @s run say none", 2],
  ['summon marker 8.5 100 5.5 {Tags:["s","s4"]}', 2],
  // Something else that is younger.
  ['summon interaction 8.5 100 6.5 {Tags:["s","s5"]}', 3],
  ['summon marker 9.5 100 5.5 {Tags:["s","s6"]}', 3],
  ["setblock 1 100 1 stone", 4],
  ['summon marker 10.5 100 5.5 {Tags:["s","s7"]}', 4],
  // A place that is not loaded.
  ["tp @e[tag=s7] 3000.5 100 3000.5", 5],
  ['summon marker 11.5 100 5.5 {Tags:["s","s8"]}', 5],
  ["execute as @e[tag=s8] run function t:body", 6],
  // A rewrite.
  ['summon marker 12.5 100 5.5 {Tags:["s","s10"]}', 6],
  ["execute as @e[tag=s10] run function t:rewrite", 7],
  ['summon marker 13.5 100 5.5 {Tags:["s","s12"],data:{n:12}}', 7],
  ["scoreboard players set @e[tag=s12] o 12", 7],
  ["tag @e[tag=s12] add late", 7],
];
const functions = {
  // The function goes on as the marker after it has become an entity.
  "t:body": ["scoreboard players set @s o 8", 'summon interaction 11.5 100 6.5 {Tags:["s","s9"]}', "scoreboard players add @s o 1", "tag @s add later", "data modify entity @s data.v set value 1",
    "execute at @s run tp @s ~ ~1 ~", "execute store result score #self o if entity @s[tag=later,scores={o=9}]", "kill @s", "execute store result score #dead o if entity @s[tag=later]", "execute store result score #listed o if entity @e[tag=later]"],
  "t:nested": ['summon marker 12.5 100 6.5 {Tags:["s","s11"]}'],
};

let wire: string;
beforeAll(() => {
  const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
  const encode = (source: string) => {
    const parsed = parser.parse(source);
    if (!parsed.ok) throw Error(`${source}: ${parsed.error.message}`);
    return serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: toCommandIR(source, parsed.nodes)});
  };
  wire = JSON.stringify({typed: encode('summon marker 6.5 100 5.5 {Tags:["typed"]}'), compared: compared.map(encode), shown: shown.map(([line]) => encode(line)), functions: Object.fromEntries(Object.entries(functions).map(([id, lines]) => [id, lines.map(encode)]))});
});

it("answers for a marker that waits as for its entity, and spawns it before Bedrock can look", async () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-pending-markers-"));
  try {
    writeInitPack(root);
    const pack = join(root, "behavior_packs", "je2be_init"), main = join(pack, "scripts", "main.js");
    renameSync(main, join(pack, "scripts", "runtime.js"));
    writeFileSync(main, `
import { system, world } from "@minecraft/server";
import { RuntimeSession, deserializeCommandIR, registerRewrite } from "./runtime.js";
const wire = ${wire};
let overworld;
const decode = text => { const read = deserializeCommandIR(text); if (!read.ok) throw Error(read.diagnostic); return read.document.ir; };
const markers = tag => overworld.getEntities({type: "je2be:marker", ...(tag && {tags: [tag]})});
let seen;
registerRewrite("test", ["t:rewrite"], {functions: {"t:rewrite": call => {
  const before = overworld.getEntities({tags: ["s10"]}).length, executor = call.entity?.hasTag("s10");
  call.runFunction("t:nested");
  seen = [before, executor, overworld.getEntities({tags: ["s11"]}).length];
}}});
const start = () => {
  const session = new RuntimeSession(undefined, command => {
    if (/^(?:execute .* run )?effect/.test(command)) return {command: "effect @e[tag=s1] slowness 5", completion: "synchronous"};
    return {command, completion: "synchronous"};
  }, {continueOnUnsupported: true});
  const {state} = session;
  for (const [id, lines] of Object.entries(wire.functions)) state.functions.set(id, lines.map(decode));
  state.functions.set("t:rewrite", []);
  state.bedrockFunctions.add("t:rewrite");
  if (!world.scoreboard.getObjective("o")) world.scoreboard.addObjective("o", "o");
  state.scores.addObjective("o");
  state.scores.takeChanged();
  return session;
};
// Bedrock lists tags in an order of its own, and Java in none.
const describe = (session, hint) => session.state.host.entities(hint).map(e => {
  const {host, scores} = session.state, field = key => host.readEntityField(e.id, key), again = host.entityById(e.id);
  const of = one => JSON.parse(JSON.stringify([one.type, [...one.tags].sort(), one.position, one.rotation, one.eyeHeight, one.boundingBox, one.dimension, one.name ?? null, one.level ?? null]));
  return [of(e), of(again), scores.get(e.id, "o") ?? null, ...["data", "CustomName", "OnGround"].map(key => JSON.stringify(field(key), (_, v) => v instanceof Map ? [...v] : typeof v === "bigint" ? String(v) : v)), field("Tags").value?.value.map(tag => tag.value).sort(), host.entityPredicateFlag(e.id, "is_on_ground")];
});
const run = (session, text) => { const {status, core, projection} = session.execute(decode(text)); return [status, core?.success, core?.success ? core.result : core?.error, projection?.ok]; };
const hint = tag => ({tags: [tag], playersOnly: false});
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "je2be:pending") return;
  overworld = world.getDimension("overworld");
  const report = {};
  try {
    for (const mode of ["entity", "waiting"]) {
      const session = start(), steps = [];
      if (mode === "waiting") session.beginTick();
      for (const line of wire.compared) { const result = run(session, line); steps.push({result, all: describe(session, hint("t")), real: markers("t").length}); }
      if (mode === "waiting") session.endTick();
      report[mode] = steps;
    }
    report.left = markers().length;
    const session = start();
    session.beginTick();
    report.shown = wire.shown.map(line => { const result = run(session, line); return {result, real: markers("s").length}; });
    const order = one => one.state.host.entities(hint("s")).map(e => e.tags.find(tag => /^s\\d/.test(tag)));
    report.order = [order(session)];
    const answers = describe(session, hint("s"));
    session.endTick();
    report.order.push(order(session));
    report.kept = JSON.stringify(answers) === JSON.stringify(describe(session, hint("s")));
    report.seen = seen;
    report.scores = Object.fromEntries(["#self", "#dead", "#listed"].map(name => [name, session.state.scores.get(name, "o")]));
    report.board = Object.fromEntries(["s1", "s12"].map(tag => [tag, world.scoreboard.getObjective("o").getScore(markers(tag)[0])]));
    report.holders = session.state.scores.trackedHolders().filter(name => name.startsWith("9"));
    const properties = entity => entity.getDynamicPropertyIds().sort().map(key => [key, key === "je2be:java_uuid" ? /^[0-9a-f-]{36}$/.test(entity.getDynamicProperty(key)) : entity.getDynamicProperty(key)]);
    const direct = start(), saved = markers("s1")[0], before = [properties(saved), saved.getTags().sort(), saved.nameTag, saved.location, saved.getRotation()];
    direct.execute(decode(wire.shown[0]));
    const other = markers("s1").find(entity => entity.id !== saved.id);
    // By type alone (#1879), asked of Bedrock while a marker waits. Many entities make that cheaper than an index.
    for (let n = 0; n < 70; n++) overworld.spawnEntity("minecraft:armor_stand", {x: 4.5, y: 100, z: 8.5});
    const chosen = one => ["marker", "armor_stand"].map(type => one.state.host.entities({tags: [], playersOnly: false, type: "minecraft:" + type}).map(e => [e.id, e.type]));
    const typed = start();
    typed.beginTick();
    typed.state.host.entities();
    run(typed, wire.typed);
    const waited = chosen(typed), waiting = waited[0].at(-1)[0];
    typed.endTick();
    const after = chosen(typed);
    report.typed = {waits: waiting.length === 19, markers: [waited[0].length, after[0].length], others: waited[1].length, same: JSON.stringify([waited[0].slice(0, -1), waited[1]]) === JSON.stringify([after[0].slice(0, -1), after[1]]), last: world.getEntity(after[0].at(-1)[0]).hasTag("typed")};
    report.saved = [before, [properties(other), other.getTags().sort(), other.nameTag, other.location, other.getRotation()]];
    console.warn("PENDING " + JSON.stringify(report));
  } catch (error) { console.warn("PENDING " + JSON.stringify({error: String(error), stack: error.stack})); }
});
`);
    const bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true});
    try {
      expect((await bds.exec("tickingarea add 0 100 0 15 100 15 pending")).result?.successCount).toBe(1);
      await expect.poll(async () => (await bds.request<boolean>("loaded", {pos: [5, 100, 5], dimension: "overworld"})).result, {timeout: 30_000}).toBe(true);
      bds.console("scriptevent je2be:pending");
      await waitForLog(bds.log, line => line.includes("PENDING ")).catch(() => { throw Error(bds.log.join("\n")); });
      type Step = {result: unknown[]; all?: unknown; real: number};
      const [report] = jsonLines(bds.log, "PENDING") as [{entity: Step[]; waiting: Step[]; left: number; shown: Step[]; order: string[][]; kept: boolean; seen: unknown; scores: unknown; board: unknown; holders: string[]; saved: unknown[]; typed: {markers: number[]}}];
      expect(report).not.toHaveProperty("error");
      for (const [i, line] of compared.entries()) {
        const {real: entities, ...entity} = report.entity[i]!, {real, ...waiting} = report.waiting[i]!;
        expect({line, ...waiting}).toEqual({line, ...entity});
        // Bedrock runs a `tp` with a rotation.
        if (i < compared.findIndex(other => other.endsWith(" 270 95"))) expect({line, real}).toEqual({line, real: 0});
        expect(entities, line).toBe((entity.all as unknown[]).length);
      }
      expect(report.entity.map(({all}) => (all as unknown[]).length).slice(0, 4)).toEqual([1, 2, 3, 3]);
      expect(report.left).toBe(0);
      expect(report.shown.map(({real}, i) => [shown[i]![0], real])).toEqual(shown);
      const order = ["s1", "s3", "s4", "s5", "s6", "s7", "s9", "s10", "s11", "s12"].filter(tag => report.order[0]!.includes(tag));
      expect(report.order).toEqual([order, order]);
      expect(order).toEqual(expect.arrayContaining(["s1", "s3", "s4", "s5", "s6", "s9", "s10", "s11", "s12"]));
      expect(report.kept).toBe(true);
      expect(report.seen).toEqual([1, true, 1]);
      expect(report.scores).toEqual({"#self": 1, "#dead": 1, "#listed": 0});
      expect(report.board).toEqual({s1: 5, s12: 12});
      expect(report.holders).toEqual([]);
      expect(report.saved[0]).toEqual(report.saved[1]);
      expect(report.typed).toEqual({waits: true, markers: [report.typed.markers[0], report.typed.markers[0]], others: 70, same: true, last: true});
    } finally { await bds.stop(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
});
