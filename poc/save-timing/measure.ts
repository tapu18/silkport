// BDS が動的プロパティ・スコアボード・構造物・ブロック・エンティティをいつディスクに書くかと、強制終了で何が残るかを測る（#392）。
// 実行: npm run build:pack && node poc/save-timing/measure.ts [area|player|none|kill ...]（1件 2〜5分。results.<名前>.json）
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BedrockServer, paths } from "@je2be/bridge";
import { bridgeScriptApiVersion } from "../../packages/bridge/src/bedrock.ts";
import { watch, type Flush } from "./watch.ts";

const script = (player: boolean) => `
import { BlockPermutation, StructureSaveMode, system, world } from "@minecraft/server";
${player ? 'import { spawnSimulatedPlayer } from "@minecraft/server-gametest";' : ""}
const out = (name, value) => console.warn("SAVE_" + name + " " + JSON.stringify(value));
const sign = {x: 12, y: -50, z: 12}, tickIn = text => Number(/TICK=(\\d+)/.exec(text ?? "")?.[1] ?? 0);
let t = 0, running = false, dim, entity, sim;
world.afterEvents.worldLoad.subscribe(() => { dim = world.getDimension("overworld"); });
const objective = () => world.scoreboard.getObjective("probe_state") ?? world.scoreboard.addObjective("probe_state");
const stored = () => ({
  property: tickIn(world.getDynamicProperty("probe")), scoreboard: Math.max(0, ...objective().getParticipants().map(p => tickIn(p.displayName))),
  structure: Math.max(0, ...world.structureManager.getWorldStructureIds().filter(id => id.startsWith("probe:s")).map(id => Number(id.slice(7)))),
  entity: tickIn(dim.getEntities({type: "minecraft:armor_stand"})[0]?.getDynamicProperty("probe")), block: tickIn(dim.getBlock(sign)?.getComponent("minecraft:sign")?.getText()) });
const command = text => { try { return dim.runCommand(text).successCount; } catch (error) { return String(error); } };
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id === "save:start") { running = true; t = Number(message); ${player ? 'sim = spawnSimulatedPlayer({dimension: dim, x: 20, y: -59, z: 20}, "Sim");' : ""} }
  if (id === "save:leave") sim?.disconnect();
  if (id === "save:stored") out("STORED", stored());
  if (id === "save:now") out("NOW", t);
  if (id === "save:commands") out("COMMANDS", Object.fromEntries(["save hold", "save query", "save resume", "save-all"].map(c => [c, command(c)])));
});
system.runInterval(() => {
  if (!running) return;
  const text = "TICK=" + ++t + ";";
  world.setDynamicProperty("probe", "property" + text);
  for (const p of objective().getParticipants()) objective().removeParticipant(p);
  objective().setScore("scoreboard" + text, 1);
  if (t % 20 === 0) {
    for (const id of world.structureManager.getWorldStructureIds()) if (id.startsWith("probe:s")) world.structureManager.delete(id);
    world.structureManager.createEmpty("probe:s" + t, {x: 1, y: 1, z: 1}, StructureSaveMode.World);
  }
  if (!dim.isChunkLoaded(sign)) return;
  entity ??= dim.getEntities({type: "minecraft:armor_stand"})[0];
  if (!entity?.isValid) {
    dim.setBlockType({x: 8, y: -51, z: 8}, "minecraft:stone");
    entity = dim.spawnEntity("minecraft:armor_stand", {x: 8, y: -50, z: 8});
  }
  entity.setDynamicProperty("probe", "entity" + text);
  if (!dim.getBlock(sign).getComponent("minecraft:sign")) dim.setBlockPermutation(sign, BlockPermutation.resolve("minecraft:standing_sign"));
  dim.getBlock(sign).getComponent("minecraft:sign").setText("block" + text);
});`;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Ticks = Record<string, number>;

/** A pack that puts its tick into every kind of saved data, on every tick (structures: every 20). */
async function withServer<T>(opts: {area: boolean; player: boolean}, run: (bds: BedrockServer, restarted: (next: BedrockServer) => void) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(paths.servers, "save-timing-"));
  mkdirSync(join(dir, "scripts"));
  writeFileSync(join(dir, "scripts", "main.js"), script(opts.player));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    format_version: 2, header: {name: "save timing", description: "", uuid: "0f5b61d0-7c0c-4f1e-9b8e-3920000000a1", version: [1, 0, 0], min_engine_version: [1, 26, 70]},
    modules: [{type: "script", language: "javascript", uuid: "0f5b61d0-7c0c-4f1e-9b8e-3920000000a2", version: [1, 0, 0], entry: "scripts/main.js"}],
    dependencies: [{module_name: "@minecraft/server", version: bridgeScriptApiVersion()}, ...(opts.player ? [{module_name: "@minecraft/server-gametest", version: "1.0.0-beta"}] : [])],
  }));
  let bds: BedrockServer | undefined;
  try {
    bds = await BedrockServer.start({behaviorPacks: [dir], ...(!opts.area && {tickingArea: false})});
    return await run(bds, next => { bds = next; });
  } finally { await bds?.stop(); rmSync(dir, {recursive: true, force: true}); }
}
let asked = 0;
async function ask<T>(bds: BedrockServer, what: "stored" | "now" | "commands"): Promise<T> {
  const mark = `SAVE_${what.toUpperCase()} `, before = bds.log.filter(line => line.includes(mark)).length;
  asked++;
  bds.console(`scriptevent save:${what}`);
  for (let i = 0; i < 200; i++) {
    await sleep(20);
    const line = bds.log.filter(l => l.includes(mark))[before];
    if (line) return JSON.parse(line.slice(line.indexOf(mark) + mark.length)) as T;
  }
  throw Error(`no answer to ${what} (${asked})`);
}
const db = join(paths.bedrockServer, "worlds", "je2be-test", "db");
const version = (bds: BedrockServer) => bds.log.find(line => line.includes("Version: "))?.replace(/.*Version: /, "");
const ticksOf = (flush: Flush): Ticks => {
  const ticks: Ticks = {};
  for (const {key, marks} of flush.writes) {
    for (const [name, tick] of marks) ticks[name] = Math.max(ticks[name] ?? 0, tick);
    const structure = /^structuretemplate_probe:s(\d+)$/.exec(key);
    if (structure) ticks.structure = Math.max(ticks.structure ?? 0, Number(structure[1]));
  }
  return ticks;
};
const mean = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) / values.length);

/** What a kill at each 100 ms would have left, between the first save of every kind and the end. */
function losses(flushes: {at: number; ticks: Ticks}[], end: {at: number; tick: number}): unknown {
  const disk: Ticks = {}, ages: Record<string, number[]> = {}, ahead: Record<string, number[]> = {property: [], scoreboard: []};
  let next = 0;
  for (let at = 0; at <= end.at; at += 100) {
    while (next < flushes.length && flushes[next]!.at <= at) Object.assign(disk, flushes[next++]!.ticks);
    if (["property", "scoreboard", "entity", "block"].some(name => disk[name] === undefined)) continue;
    const live = end.tick - (end.at - at) / 50;
    for (const [name, tick] of Object.entries(disk)) (ages[name] ??= []).push(live - tick);
    for (const name of ["property", "scoreboard"]) ahead[name]!.push(disk[name]! - disk.block!);
  }
  const summary = (values: number[]) => ({mean: mean(values), max: Math.round(Math.max(...values))});
  return ages.property && {
    lostTicks: Object.fromEntries(Object.entries(ages).map(([name, values]) => [name, summary(values)])),
    comparedWithBlocks: Object.fromEntries(Object.entries(ahead).map(([name, values]) => [name,
      {meanDistance: mean(values.map(Math.abs)), newerShare: Number((values.filter(v => v > 0).length / values.length).toFixed(2)), maxNewer: Math.max(...values), maxOlder: -Math.min(...values)}])),
  };
}

const timeline = (name: "area" | "player" | "none") => withServer({area: name === "area", player: name === "player"}, async bds => {
  const watching = watch(db);
  const events: {at: number; what: string; tick: number}[] = [];
  const event = async (what: string) => { const tick = await ask<number>(bds, "now"); events.push({at: Date.now() - watching.started, what, tick}); };
  bds.console("scriptevent save:start 0");
  await event("start");
  await sleep(130_000);
  await event("end of the undisturbed run");
  const commands = await ask(bds, "commands");
  if (name === "player") { bds.console("scriptevent save:leave"); await event("player left"); await sleep(6000); }
  if (name === "area") { bds.console("tickingarea remove_all"); await event("ticking area removed"); await sleep(6000); }
  await bds.saveHold();
  await event("save hold ready");
  await sleep(1000);
  bds.console("save resume");
  await event("save resume");
  await sleep(6000);
  watching.stop();
  const flushes = watching.flushes.map(f => ({at: f.at, ticks: ticksOf(f)}));
  return {date: new Date().toISOString(), bedrock: version(bds), scriptCommands: commands, events, flushes,
    ifKilled: losses(flushes.filter(f => f.at <= events[1]!.at), events[1]!)};
});

/** Real kills, against what the files held just before. */
const kill = () => withServer({area: true, player: false}, async (first, restarted) => {
  let bds = first, tick = 0;
  const trials = [];
  for (const waitMs of [12_000, 33_000, 41_000, 47_000, 58_000]) {
    const watching = watch(db);
    bds.console(`scriptevent save:start ${tick}`);
    await sleep(waitMs);
    tick = await ask<number>(bds, "now");
    bds = await bds.restart({kill: true});
    restarted(bds);
    watching.stop();
    const onDisk: Ticks = {};
    for (const flush of watching.flushes) Object.assign(onDisk, ticksOf(flush));
    const restored = await ask<Ticks>(bds, "stored");
    trials.push({waitMs, killedAt: tick, onDisk, restored});
  }
  return {date: new Date().toISOString(), bedrock: version(bds), trials};
});

const names = process.argv.slice(2);
for (const name of names.length ? names : ["area", "player", "none", "kill"]) {
  if (name !== "area" && name !== "player" && name !== "none" && name !== "kill") throw Error(`unknown case ${name}`);
  const result = name === "kill" ? await kill() : await timeline(name);
  writeFileSync(new URL(`results.${name}.json`, import.meta.url), JSON.stringify(result, null, 1).replace(/\n {3,}/g, " ").replace(/\n {2}([}\]])/g, " $1") + "\n");
  console.log(name, JSON.stringify("trials" in result ? result.trials : {commands: result.scriptCommands, events: result.events, ifKilled: result.ifKilled}, null, 1));
}
