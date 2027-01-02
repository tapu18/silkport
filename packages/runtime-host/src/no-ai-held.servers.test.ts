// #1306, #2041, #2042: `NoAI` of every mob that the runtime stops (core features/entity/no-ai.ts), each next to something it would
// attack or flee from: saved in the Java world, summoned by the runtime in the air, moved by a command, knocked back, ridden,
// over a restart, and released. The scenario datapack/noai-held compares some of them with Java.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { CommandParser, noAiTypes, serializeCommandIR, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";
import { early } from "./no-ai-strays.ts";

const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const ir = (line: string) => { const parsed = parser.parse(line); if (!parsed.ok) throw Error(`${line}: ${parsed.error.message}`); return serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: toCommandIR(line, parsed.nodes)}); };

const held = [...noAiTypes].map(id => id.slice("minecraft:".length));
/** A world has room for 96 pens. The types are dealt out in turn, so that each world has some that attack. */
const GROUPS = Math.ceil(held.length / 32);
const groups = Array.from({length: GROUPS}, (_, n) => held.filter((_, i) => i % GROUPS === n).join(" "));
/** Bedrock types that some of them go for or flee from. The others get a player. */
const victims: Record<string, string> = {evoker: "villager_v2", iron_golem: "zombie", llama: "wolf", frog: "slime", wandering_trader: "zombie", snow_golem: "zombie",
  cat: "rabbit", wolf: "rabbit", fox: "chicken", polar_bear: "fox", villager: "zombie", armadillo: "spider"};
/** Types that only walk about: whether one does within the time is up to chance, and no-ai.servers.test.ts sees them walk. */
const peaceful = ["armadillo", "chicken", "copper_golem", "cow", "horse", "pig", "sheep", "villager"];

/**
 * `s`: saved with NoAI, `c`: saved without, both with a victim. `m`: summoned with NoAI by the runtime, in the air. A shulker
 * hangs from the ceiling instead: with no block to hold on to, it jumps to another pen every tick until it is put back (#2084).
 */
type Pen = {tag: string; type: string; group: "s" | "c" | "m"; x: number; z: number; victim?: string};
const at = ({x, z, group, type}: Pen) => `${x - 1}.5 ${group !== "m" ? "88" : type === "shulker" ? "95" : "89.5"} ${z}.5`;

/** The pens of some types, the lines the runtime gets about them, and the script that watches them. */
function plan(held: readonly string[]) {
  const pens: Pen[] = held.flatMap(type => (["s", "c", "m"] as const).map(group => ({type, group}))).map(({type, group}, n) =>
    ({tag: `${group}_${type}`, type, group, x: 4 + (n % 12) * 8, z: 4 + Math.floor(n / 12) * 8, ...(group !== "m" && {victim: victims[type] ?? "player"})}));
  const tagsOf = (...groups: Pen["group"][]) => pens.filter(({group}) => groups.includes(group)).map(({tag}) => tag);
  const stopped = tagsOf("s", "m");
  const knocked = stopped.filter(tag => ["cat", "wolf", "fox", "polar_bear", "cow", "sheep", "pig", "villager", "copper_golem"].includes(tag.slice(2)));
  const ridden = tagsOf("s").filter(tag => ["s_horse", "s_camel"].includes(tag));

  const lines = {
    summon: pens.filter(({group}) => group === "m").map(pen => `summon ${pen.type} ${at(pen)} {NoAI:1b,PersistenceRequired:1b,Tags:["${pen.tag}"]}`),
    read: stopped.map(tag => `data get entity @e[tag=${tag},limit=1] NoAI`),
    move: stopped.map(tag => `execute as @e[tag=${tag},limit=1] at @s run tp @s ~-0.25 ~ ~0.25`),
    release: [...tagsOf("s").map(tag => `data merge entity @e[tag=${tag},limit=1] {NoAI:0b}`), ...tagsOf("m").map(tag => `data remove entity @e[tag=${tag},limit=1] NoAI`)],
  };

  const observer = `
import {strays} from "./early.js";
import {EntityDamageCause, GameMode, system, world} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
import {session, deserializeCommandIR} from "./main.js";
const lines = ${JSON.stringify(Object.fromEntries(Object.entries(lines).map(([name, list]) => [name, list.map(ir)])))};
const pens = ${JSON.stringify(pens)}, stopped = ${JSON.stringify(stopped)}, knocked = ${JSON.stringify(knocked)}, ridden = ${JSON.stringify(ridden)}, saved = ${JSON.stringify(tagsOf("s", "c"))};
const dim = () => world.getDimension("overworld");
const out = (kind, row) => console.warn("HELD_TEST " + JSON.stringify({kind, ...row}));
/** What a failure shows: the last place the steps got to. */
const progress = (at, row) => out("progress", {at, tick: system.currentTick, ...row});
const run = name => lines[name].map(line => { const {core} = session.execute(deserializeCommandIR(line).document.ir); return core?.success ? core.result : core?.error ?? "not executed"; });
const one = tag => dim().getEntities({tags: [tag]})[0];
const round = value => Math.round(value * 1000) / 1000;
const hits = {}, fired = {}, conjured = [];
/** Shots of the mobs that are not stopped. Whether one hits is up to chance: an arrow can start past the victim (#2066). */
world.afterEvents.entitySpawn.subscribe(({entity}) => {
  const owner = entity.isValid && entity.getComponent("minecraft:projectile")?.owner, tag = owner?.isValid && owner.getTags()[0];
  if (tag && !stopped.includes(tag)) fired[tag] = (fired[tag] ?? 0) + 1;
});
/** Vexes that came next to a stopped evoker. Those of the other one fly through the walls. */
world.afterEvents.entitySpawn.subscribe(({entity}) => {
  if (!entity.isValid || entity.typeId !== "minecraft:vex") return;
  const {x, z} = entity.location;
  if (pens.some(pen => pen.tag === "s_evoker" && Math.abs(pen.x - x) < 4 && Math.abs(pen.z - z) < 4)) conjured.push(entity);
});
world.afterEvents.entityHurt.subscribe(({damageSource: {damagingEntity}}) => { const tag = damagingEntity?.isValid && damagingEntity.getTags()[0]; if (tag) hits[tag] = (hits[tag] ?? 0) + 1; });
/** The farthest each entity goes from where it is now, in any direction. */
async function watch(tags, ticks, each) {
  progress("watch", {ticks});
  const rows = tags.map(tag => { const e = one(tag); return {tag, e, from: e?.location, most: 0}; });
  for (let i = 0; i < ticks; i++) {
    await system.waitTicks(1);
    if (i % 100 === 99) progress("watched", {ticks: i + 1});
    each?.();
    for (const row of rows) if (row.e?.isValid) { const {x, y, z} = row.e.location; row.most = Math.max(row.most, Math.hypot(x - row.from.x, y - row.from.y, z - row.from.z)); }
  }
  return Object.fromEntries(rows.map(({tag, e, most}) => [tag, e?.isValid ? round(most) : null]));
}
const ops = {
  async first() {
    dim().runCommand("time set midnight");
    const summoned = run("summon");
    await system.waitTicks(3);
    const victims = pens.filter(({victim}) => victim).map(({victim, x, z, tag}, n) => {
      const place = {x: x + 1.5, y: 88, z: z + 0.5};
      const entity = victim === "player" ? spawnSimulatedPlayer({dimension: dim(), ...place}, "victim" + n, GameMode.Survival) : dim().spawnEntity("minecraft:" + victim, place, {initialPersistence: true});
      return {entity, place, tag};
    });
    const shots = {};
    const care = () => {
      for (const {entity, place} of victims) if (entity.isValid) { entity.getComponent("minecraft:health")?.resetToMaxValue(); const {x, z} = entity.location; if (Math.hypot(x - place.x, z - place.z) > 0.3) entity.teleport(place); }
      for (const tag of saved) one(tag)?.getComponent("minecraft:health")?.resetToMaxValue();
      // What is left of a shot at the end of its tick, in the pen of a stopped mob.
      for (const {tag, x, z, group} of pens) if (group === "s") for (const e of dim().getEntities({location: {x: x - 3, y: 88, z: z - 3}, volume: {x: 6, y: 8, z: 6}})) {
        if (e.getComponent("minecraft:projectile")?.owner?.hasTag(tag)) shots[e.id] = {tag, ticks: (shots[e.id]?.ticks ?? 0) + 1};
      }
    };
    for (const tag of stopped) { const e = one(tag); strays.push({tag, e, from: e.location, most: 0}); }
    out("held", {summoned, reads: run("read"), moved: await watch([...stopped, ...${JSON.stringify(tagsOf("c"))}], 300, care), strayed: Object.fromEntries(strays.splice(0).map(({tag, most}) => [tag, round(most)])), hits, fired, shots: Object.values(shots), vexes: conjured.filter(vex => vex.isValid).length,
      effects: Object.fromEntries(stopped.map(tag => [tag, one(tag)?.getEffects().map(({typeId}) => typeId)]).filter(([, list]) => list?.length))});
    for (const {entity} of victims) if (entity.isValid) entity.remove();
    await system.waitTicks(2);
    // Java does not knock a mob with NoAI back. Putting it back leaves its rider on; an untamed horse throws one off by itself.
    one("s_horse")?.getComponent("minecraft:tamemount").tame(false);
    const riders = ridden.map((tag, n) => { const e = one(tag), rider = spawnSimulatedPlayer({dimension: dim(), ...e.location}, "rider" + n, GameMode.Survival); return {rider, rode: e.getComponent("minecraft:rideable").addRider(rider)}; });
    const attacker = riders[0]?.rider ?? spawnSimulatedPlayer({dimension: dim(), ...one(knocked[0]).location}, "attacker", GameMode.Survival);
    const struck = knocked.map(tag => one(tag).applyDamage(1, {cause: EntityDamageCause.entityAttack, damagingEntity: attacker}));
    out("struck", {struck, moved: await watch(stopped, 60), riding: riders.map(({rider, rode}) => rode && !!rider.getComponent("minecraft:riding"))});
    for (const player of new Set([attacker, ...riders.map(({rider}) => rider)])) player.remove();
    await system.waitTicks(2);
    const before = stopped.map(tag => one(tag).location), result = run("move"), places = stopped.map(tag => one(tag).location);
    out("commanded", {result, by: places.map(({x, y, z}, n) => [x - before[n].x, y - before[n].y, z - before[n].z].map(round)), moved: await watch(stopped, 40)});
    const before2 = stopped.map(tag => one(tag).location);
    out("places", {places: Object.fromEntries(stopped.map((tag, n) => [tag, before2[n]]))});
  },
  async second() {
    out("restarted", {reads: run("read"), places: Object.fromEntries(stopped.map(tag => [tag, one(tag)?.location])), moved: await watch(stopped, 200)});
    const result = run("release");
    out("released", {result, moved: await watch(stopped, 300)});
  },
};
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "test:held") return;
  (async () => {
    // By the second step, some that are not stopped have blown up or become another mob.
    const needed = message === "first" ? saved : stopped;
    for (let n = 0; !session || !needed.every(one); n++) {
      if (n % 100 === 0) progress("wait", {session: !!session, missing: needed.filter(tag => !one(tag))});
      await system.waitTicks(1);
    }
    progress("start " + message);
    await ops[message]();
    out("done", {});
  })().catch(error => out("error", {error: String(error) + error.stack}));
});`;
  return {pens, tagsOf, stopped, knocked, ridden, observer};
}

it.each(groups)("keeps each held mob in place and harmless, where a command puts it, over a restart, and lets it go: %s", async names => {
  const {pens, tagsOf, stopped, knocked, ridden, observer} = plan(names.split(" "));
  // Stone between the pens, so that no mob sees another's victim.
  const pen = ({x, z}: Pen) => [`fill ${x - 4} 87 ${z - 4} ${x + 3} 96 ${z + 3} stone`, `fill ${x - 3} 88 ${z - 3} ${x + 2} 95 ${z + 2} air`];
  const saved = pens.filter(({group}) => group !== "m").map(pen => `summon ${pen.type} ${at(pen)} {${pen.group === "c" ? "" : "NoAI:1b,"}PersistenceRequired:1b,Tags:["${pen.tag}"]}`);
  const {work, world, report} = await buildConvertedWorld({
    id: "no-ai-held", description: "", setup: ["gamerule spawn_mobs false", "gamerule mob_griefing false", "difficulty normal", "forceload add 0 0 95 79", ...pens.flatMap(pen), ...saved],
    actions: [], observe: {},
  }, []);
  let bds: BedrockServer | undefined;
  try {
    expect(report.entities.fields.filter(({field}) => field === "NoAI")).toEqual([]);
    const pack = join(world, "behavior_packs/je2be_init"), file = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(join(pack, "scripts/early.js"), early);
    writeFileSync(join(pack, "scripts/observer.js"), observer);
    manifest.modules[0].entry = "scripts/observer.js";
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    writeFileSync(file, JSON.stringify(manifest));
    bds = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, tickingArea: [0, 0, 95, 79]});
    const measure = async (step: string) => {
      const from = bds!.log.length;
      bds!.console(`scriptevent test:held ${step}`);
      // Each step has a server of its own. This also ends when the server does, which took the whole time before (#2185).
      await bds!.waitForLog(line => /HELD_TEST .*"kind":"(?:done|error)"/.test(line), 120_000, `step ${step}`).catch((error: Error) => {
        const last = bds!.log.slice(from).filter(line => /HELD_TEST .*"kind":"progress"|terminating/.test(line)).slice(-4);
        throw Error(`${error.message}\n${last.map(line => line.slice(0, 500)).join("\n") || "no progress"}`);
      });
      const rows = Object.fromEntries(jsonLines<Record<string, any>>(bds!.log.slice(from), "HELD_TEST").map(({kind, ...row}) => [kind, row]));
      console.log(step, JSON.stringify(rows));
      expect(rows.error).toBeUndefined();
      return rows;
    };
    const still = (moved: Record<string, number | null>) => {
      for (const tag of stopped) { expect(moved[tag], tag).not.toBeNull(); expect(moved[tag], tag).toBeLessThanOrEqual(0.05); }
    };
    const {held: state, struck, commanded, places} = await measure("first");
    expect(state.summoned).toEqual(tagsOf("m").map(() => 1));
    expect(state.reads).toEqual(stopped.map(() => 1));
    still(state.moved);
    // Before it is put back, a mob may have made its own step or hop, but not have gone to another place.
    for (const tag of stopped) expect(state.strayed[tag], tag).toBeLessThanOrEqual(1);
    for (const tag of stopped) expect(state.hits[tag], tag).toBeUndefined();
    // A shot is seen in the tick that it comes at most.
    for (const {tag, ticks} of state.shots) expect(ticks, tag).toBeLessThanOrEqual(1);
    expect(state.vexes).toBe(0);
    expect(state.effects).toEqual({});
    // The same types without the flag go about or attack in the same place, so standing still means something. What a single mob
    // does in 300 ticks is up to chance (a panda or a camel can sit all the time, an evoker's fangs can miss): only most of them count.
    const idle = tagsOf("c").filter(tag => !peaceful.includes(tag.slice(2)) && Math.max(state.moved[tag] ?? Infinity, state.hits[tag] ?? 0, state.fired[tag] ?? 0) <= 0.05);
    expect(idle.length, idle.join()).toBeLessThanOrEqual(5);
    const controls = tagsOf("c"), shooters = ["c_shulker", "c_skeleton", "c_stray", "c_bogged", "c_parched", "c_snow_golem"].filter(tag => controls.includes(tag));
    expect(Object.keys(state.fired)).toEqual(expect.arrayContaining(shooters));
    expect(["c_iron_golem", "c_vindicator", "c_zombie", "c_husk", "c_drowned", "c_zoglin", "c_wither_skeleton"].filter(tag => state.hits[tag])).not.toEqual([]);
    expect(struck.struck).toEqual(knocked.map(() => true));
    still(struck.moved);
    expect(struck.riding).toEqual(ridden.map(() => true));
    expect(commanded.result).toEqual(stopped.map(() => 1));
    for (const [n, tag] of stopped.entries()) for (const [axis, by] of [-0.25, 0, 0.25].entries()) expect(commanded.by[n][axis], tag).toBeCloseTo(by, 2);
    still(commanded.moved);
    bds = await bds.restart();
    const {restarted, released} = await measure("second");
    expect(restarted.reads).toEqual(stopped.map(() => 1));
    still(restarted.moved);
    for (const tag of stopped) for (const axis of ["x", "y", "z"] as const) expect(Math.abs(restarted.places[tag][axis] - places.places[tag][axis]), tag).toBeLessThanOrEqual(0.05);
    expect(released.result).toEqual(stopped.map(() => 1));
    // Those in the air come down, but those that fly may hover, and a shulker stays on its ceiling.
    for (const tag of tagsOf("m")) if (!/_(?:bat|bee|allay|blaze|ghast|happy_ghast|parrot|phantom|vex|shulker)$/.test(tag)) expect(released.moved[tag] ?? Infinity, tag).toBeGreaterThan(0.5);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 600_000);
