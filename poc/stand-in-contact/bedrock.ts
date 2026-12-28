import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { INIT_LOG_MARK } from "@je2be/converter";
import { createSimulatedPlayerPack } from "../../packages/bridge/src/simulated-player.ts";
import { gateways, GRID, GRID2, YARD, lookAt, mobs, native, playerBlock, playerPhases, players, rows, starts, timeline, watches, windCharges, type Run } from "./layout.ts";

/** Runs a function of the converted datapacks, as a converted command does. */
const runner = `
import {system, world} from "@minecraft/server";
import * as main from "./main.js";
system.afterEvents.scriptEventReceive.subscribe(({id: event, message}) => {
  // The runtime keeps Java's height of what it has elsewhere, such as below the world (#1816).
  if (event === "probe:heights") for (const entity of world.getDimension("overworld").getEntities()) {
    const y = entity.getDynamicProperty("je2be:above_plate"), tag = entity.getTags().find(tag => tag.includes("."));
    if (tag && y !== undefined) console.warn("CONTACT_HEIGHT " + JSON.stringify({tag, y}));
  }
  if (event !== "probe:run") return;
  const id = "p:" + message;
  try {
    const {status} = main.session.execute({source: "function " + id, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: 9 + id.length, value: {kind: "resource", id, tag: false}}]}});
    if (status !== "executed") console.warn("CONTACT_FAILED " + id + " " + status);
  } catch (error) { console.warn("CONTACT_FAILED " + id + " " + error + error.stack); }
});
`;
const driver = `
import {system, world, GameMode, ItemStack, Direction} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
const data = ${JSON.stringify({timeline, native, gateways, windCharges, watches, starts, rows: Object.keys(rows), phases: playerPhases, lookAt, mobs: Object.keys(mobs), players, blocks: Object.fromEntries((["dig", "place"] as const).map(phase => [phase, players.map(({at}) => playerBlock(phase, at))]))})};
const run = {entities: {}, changed: [], sculk: {}, hunted: {}, players: {}, notes: []};
const vector = ([x, y, z]) => ({x, y, z}), fixed = (list, d = 2) => list.map(n => Number(n.toFixed(d)) + 0);
const dimensions = ["overworld", "nether", "the_end"];
let changed = new Set(), dim, sims = [], hunting = false;
const find = tag => { for (const id of dimensions) { const entity = world.getDimension(id).getEntities({tags: [tag]})[0]; if (entity) return entity; } };
const name = entity => entity.getTags().find(tag => tag.includes(".")) ?? entity.typeId;
const note = text => { if (!run.notes.includes(text)) run.notes.push(text); };
world.afterEvents.projectileHitEntity.subscribe(event => { const hit = event.getEntityHit()?.entity; if (hit) note(event.projectile?.typeId + " hit " + name(hit)); });
world.afterEvents.entityHitEntity.subscribe(({damagingEntity, hitEntity}) => { if (damagingEntity.typeId === "minecraft:player") note("player hit " + name(hitEntity)); });
world.afterEvents.playerInteractWithEntity.subscribe(({target}) => note("player used " + name(target)));
world.beforeEvents.playerInteractWithEntity.subscribe(({target}) => { const text = "player tried " + name(target); system.run(() => note(text)); });
const watch = () => {
  for (const {tag, at, bedrock: {type, state, idle}} of data.watches) {
    if (changed.has(tag)) continue;
    const block = dim.getBlock(vector(at));
    if (type ? block?.typeId === type : (block?.permutation.getState(state) ?? idle) !== idle) changed.add(tag);
  }
};
const see = row => {
  for (const tag of Object.keys(data.starts).filter(tag => tag.startsWith(row + ".") || tag.startsWith(row + "_other."))) {
    const entity = find(tag);
    if (!entity) { run.entities[tag] = null; continue; }
    const {x, y, z} = entity.location, health = entity.getComponent("minecraft:health")?.currentValue, id = entity.dimension.id.replace("minecraft:", "");
    run.entities[tag] = {at: fixed([x, y, z]), ...(id !== "overworld" && {dimension: id === "nether" ? "the_nether" : id}), ...(health !== undefined && {health: fixed([health], 1)[0]}),
      ...(entity.getComponent("minecraft:onfire") && {burning: true}), ...(entity.getComponent("minecraft:riding") && {riding: true}), ...(Math.hypot(...Object.values(entity.getVelocity())) > 0.1 && {moving: true})};
  }
};
const hunt = () => {
  for (const mob of data.mobs) {
    const target = find("mob." + mob)?.target, prefix = "target_" + mob + ".", tag = target?.getTags().find(tag => tag.startsWith(prefix)), kind = tag?.slice(prefix.length);
    if (!kind || run.hunted[mob]?.includes(kind)) continue;
    (run.hunted[mob] ??= []).push(kind);
    if (kind !== "prey") target.remove();
  }
};
const each = act => data.players.forEach((player, i) => { try { act(sims[i], player, i); } catch (error) { note(player.kind + " " + error); } });
const steps = {
  run: fn => system.sendScriptEvent("probe:run", fn),
  java: () => {},
  native: when => {
    for (const [dimension, command] of data.native[when]) if (!world.getDimension(dimension).runCommand(command).successCount) note("failed: " + command);
    if (when === "before") for (const at of data.gateways) dim.setBlockType(vector(at), "minecraft:end_gateway");
    else for (const at of data.windCharges) dim.spawnEntity("minecraft:wind_charge_projectile", vector(at)).applyImpulse({x: 0, y: -0.5, z: 0});
  },
  clear: () => { changed.clear(); },
  clear_sculk: () => { for (const tag of [...changed]) if (tag.startsWith("sculk.")) changed.delete(tag); },
  sculk: phase => { run.sculk[phase] = [...changed].filter(tag => tag.startsWith("sculk.")).map(tag => tag.slice(6)).sort(); },
  hunt: () => { hunting = true; }, hunted: () => { hunting = false; },
  hold: phase => each((sim, {at}) => {
    sim.teleport(vector(at), {rotation: {x: 0, y: 0}});
    sim.selectedSlotIndex = 0;
    const item = {place: "stone", fish: "fishing_rod"}[phase];
    sim.getComponent("minecraft:inventory").container.setItem(0, item && new ItemStack("minecraft:" + item, 1));
  }),
  look: phase => each((sim, {at}) => sim.lookAtLocation(vector(at.map((n, i) => n + data.lookAt[phase][i])))),
  do: phase => each((sim, {kind, at: [x, y, z]}) => {
    if (phase === "button") note("interact " + kind + " " + sim.interact());
    if (phase === "dig") note("attack " + kind + " " + sim.attack());
    if (phase === "dig" || phase === "button") note("view " + phase + " " + kind + " " + sim.getEntitiesFromViewDirection({maxDistance: 6}).map(({entity}) => entity.typeId).join());
    if (phase === "place") note("place " + kind + " " + sim.useItemInSlotOnBlock(0, {x: Math.floor(x), y: -61, z: Math.floor(z) + 2}, Direction.Up, {x: 0.92, y: 1, z: 0.12}));
    if (phase === "fish") note("fish " + kind + " " + sim.useItemInSlot(0));
  }),
  see: what => {
    if (what === "grid") { system.sendScriptEvent("probe:heights", ""); return data.rows.forEach(see); }
    see(what);
    if (!data.phases.includes(what)) return;
    const moved = {}, done = [];
    each((sim, {kind, at}, i) => {
      const {x, y, z} = sim.location, by = fixed([x - at[0], y - at[1], z - at[2]]);
      if (Math.hypot(...by) > 0.05) moved[kind] = by;
      if (data.blocks[what] && dim.getBlock(vector(data.blocks[what][i])).typeId === (what === "dig" ? "minecraft:air" : "minecraft:stone")) done.push(kind);
      if (what === "button" && changed.has("button." + kind)) done.push(kind);
    });
    run.players[what] = {moved, done: done.sort()};
  },
  end: () => {
    run.changed = [...changed].filter(tag => !/^(sculk|button)\\./.test(tag)).sort();
    run.notes.sort();
    const text = JSON.stringify(run);
    for (let at = 0; at < text.length; at += 1500) console.warn("CONTACT_PART " + JSON.stringify({part: text.slice(at, at + 1500)}));
    console.warn("CONTACT_END");
  },
};
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:contact") return;
  try {
    dim = world.getDimension("overworld");
    for (const {name, at} of data.players) sims.push(spawnSimulatedPlayer({...vector(at), dimension: dim}, name, GameMode.Survival));
    let next = 0;
    for (let tick = 0; next < data.timeline.length; tick++) {
      for (; data.timeline[next]?.[0] <= tick; next++) {
        const [verb, arg] = data.timeline[next][1].split(" ");
        steps[verb](arg);
      }
      if (tick > 60) watch();
      if (hunting) hunt();
      await system.waitTicks(1);
    }
  } catch (error) { console.warn("CONTACT_FAILED " + error + error.stack); console.warn("CONTACT_END"); }
});
`;

export function addRunner(world: string): void {
  const pack = join(world, "behavior_packs/je2be_init"), path = join(pack, "manifest.json");
  writeFileSync(join(pack, "scripts/probe.js"), runner);
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.modules[0].entry = "scripts/probe.js";
  writeFileSync(path, JSON.stringify(manifest));
}

export async function runBedrock(world: string): Promise<Run> {
  const pack = createSimulatedPlayerPack(["unused"], true), copy = mkdtempSync(join(tmpdir(), "je2be-contact-"));
  let bds: BedrockServer | undefined;
  try {
    const manifest = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
    writeFileSync(join(pack, manifest.modules[0].entry), driver);
    cpSync(world, copy, {recursive: true});
    bds = await BedrockServer.start({world: copy, worldSettings: "preserve", betaApis: true, behaviorPacks: [pack], tickingArea: [...GRID]});
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    const area = (dimension: string, at: readonly number[], name: string) => bds!.exec(`tickingarea add ${at[0]} 0 ${at[1]} ${at[2]} 0 ${at[3]} ${name}`, dimension);
    for (const [dimension, at, name] of [["overworld", GRID2, "grid2"], ["overworld", YARD, "yard"], ["nether", [-16, -16, 47, 47], "nether"], ["the_end", [80, -16, 120, 16], "end"]] as const) {
      const {ok, error} = await area(dimension, at, name);
      if (!ok) throw Error(`tickingarea ${name}: ${error}`);
    }
    await new Promise(resolve => setTimeout(resolve, 5000));
    bds.console("scriptevent probe:contact");
    await bds.waitForLog(line => line.includes("CONTACT_END"), 200_000, "contacts");
    const failed = bds.log.filter(line => line.includes("CONTACT_FAILED") && !line.includes("p:void_"));
    if (failed.length) throw Error(failed.join("\n"));
    const run = JSON.parse(jsonLines<{part: string}>(bds.log, "CONTACT_PART").map(({part}) => part).join("")) as Run;
    for (const {tag, y} of jsonLines<{tag: string; y: number}>(bds.log, "CONTACT_HEIGHT")) if (run.entities[tag]) run.entities[tag].at[1] = y;
    run.notes.push(...bds.log.flatMap(line => /CONTACT_FAILED (p:void_.*?)(?: {4}|$)/.exec(line)?.[1] ?? []));
    return run;
  } finally {
    await bds?.stop();
    for (const dir of [pack, copy]) rmSync(dir, {recursive: true, force: true});
  }
}
