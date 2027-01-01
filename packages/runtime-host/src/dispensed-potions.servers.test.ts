import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources } from "@je2be/bridge";
import { fixedJavaVersion, collectWarnings, convertWorld, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { parseSnbt } from "@je2be/core";
import { potionEffects } from "@je2be/core/host";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../bridge/src/scenario/java-version.ts";
import { javaTicks } from "../../bridge/src/scenario/run.ts";
import type { ScenarioDatapack } from "../../bridge/src/scenario/types.ts";

// #1805: potions with custom effects that a dispenser shoots at a villager. Java is recorded in dispensed-potions.java.json
// (JE2BE_RECORD=1), and the converted world does the same in BDS.
const golden = new URL("./dispensed-potions.java.json", import.meta.url);
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);

const legacy = (version: string) => version === "1.20.4";
const effects = {
  kill: `{id:"minecraft:instant_damage",amplifier:28b,duration:-1}`, harm: `{id:"minecraft:instant_damage",duration:1}`,
  slow: `{id:"minecraft:slowness",amplifier:1b,duration:1000}`, weak: `{id:"minecraft:weakness",duration:2000}`, plain: undefined,
} as const;
type Effect = keyof typeof effects;
interface Potion { effect: Effect; item?: "lingering_potion" }
interface Trial {
  /** Potions by slot, in the world before the conversion. */
  saved?: Potion[];
  /** Commands of the converted world that bring the potions. The dispenser is at `x`, `z`. */
  fill?: (version: string, x: number, z: number) => string[];
  /** Blocks between the dispenser and the middle of the villager. */
  away?: number;
  shots?: number;
}
const contents = (version: string, effect: Effect) => {
  const list = effects[effect];
  return legacy(version) ? `{Potion:"minecraft:water"${list ? `,custom_potion_effects:[${list}]` : ""}}` : `{potion:"minecraft:water"${list ? `,custom_effects:[${list}]` : ""}}`;
};
const argument = (version: string, {effect, item = "splash_potion" as string}: {effect: Effect; item?: string}) =>
  legacy(version) ? `${item}${contents(version, effect)}` : `${item}[potion_contents=${contents(version, effect)}]`;
const stack = (version: string, effect: Effect, slot: number) => legacy(version) ? `{Slot:${slot}b,id:"minecraft:splash_potion",Count:1b,tag:${contents(version, effect)}}`
  : `{Slot:${slot}b,id:"minecraft:splash_potion",count:1,components:{"minecraft:potion_contents":${contents(version, effect)}}}`;
const Y = -59, facing = "facing=east";
const trials: Record<string, Trial> = {
  "a full dispenser": {saved: Array.from({length: 9}, () => ({effect: "kill"}))},
  // Bedrock's potion hits in its first tick. Java's flies through a target that it starts in.
  "a target close by": {saved: [{effect: "slow"}], away: 1.4},
  "different potions": {saved: [{effect: "slow"}, {effect: "plain"}, {effect: "weak"}, {effect: "harm"}], shots: 4},
  "a cloud": {saved: [{effect: "slow", item: "lingering_potion"}]},
  "item replace": {fill: (version, x, z) => [`item replace block ${x} ${Y} ${z} container.4 with ${argument(version, {effect: "slow"})}`]},
  "copied contents": {fill: (_, x, z) => [`data modify block ${x} ${Y} ${z} Items set from block 4 ${Y} 6 Items`]},
  "a placed dispenser": {fill: (version, x, z) => [`setblock ${x} ${Y} ${z} stone`, `setblock ${x} ${Y} ${z} dispenser[${facing}]{Items:[${stack(version, "weak", 2)}]}`]},
  "a cloned dispenser": {fill: (_, x, z) => [`setblock ${x} ${Y} ${z} stone`, `clone 4 ${Y} 6 4 ${Y} 6 ${x} ${Y} ${z}`]},
  "a hopper": {fill: (version, x, z) => [`setblock ${x - 1} ${Y} ${z} hopper[facing=east]`, `item replace block ${x - 1} ${Y} ${z} container.0 with ${argument(version, {effect: "slow"})}`]},
};
// A splash passes through walls and reaches 4 blocks.
const rows = Object.entries(trials).map(([name, trial], index) => ({name, x: index < 5 ? 8 : 30, z: 6 + 7 * (index % 5), index, ...trial}));

/** What each shot did to the villager, in the order of the results, because Java picks the slot at random. */
interface Shot { gone: boolean; health?: number; effects?: [id: string, amplifier: number, duration: number][] }
interface Outcome { shots: Shot[]; left: number }

function datapack(version: string): ScenarioDatapack {
  return {functions: Object.fromEntries(rows.flatMap(({index, x, z, fill, away = 2}) => [
    [`probe:fill${index}`, [`say fill ${index}`, ...fill?.(version, x, z) ?? []]],
    [`probe:target${index}`, [`kill @e[tag=target${index}]`, `summon villager ${x + 0.5 + away} -60 ${z + 0.5} {NoAI:1b,Tags:["target${index}"],Health:20f}`]],
    [`probe:on${index}`, [`setblock ${x} -60 ${z} redstone_block`]],
    [`probe:off${index}`, [`setblock ${x} -60 ${z} stone`]],
  ]))};
}
const value = (reply: string) => reply.replace(/^.*?data: /, "");
const sorted = (shots: Shot[]) => shots.sort((a, b) => JSON.stringify(a.effects ?? a.gone).localeCompare(JSON.stringify(b.effects ?? b.gone)) || (a.health ?? 0) - (b.health ?? 0));

async function buildJava(java: JavaServer, version: string): Promise<void> {
  const run = async (command: string, reply = /Changed|Replaced|filled/) => expect(await java.exec(command), command).toMatch(reply);
  await run("fill 3 -61 3 40 -61 40 stone", /./);
  await run(`setblock 4 ${Y} 6 dispenser[${facing}]`);
  await run(`item replace block 4 ${Y} 6 container.1 with ${argument(version, {effect: "slow"})}`);
  for (const {x, z, saved} of rows) {
    // A closed cell of three blocks in front of the dispenser.
    await run(`fill ${x} -60 ${z - 1} ${x + 4} -57 ${z + 1} stone`);
    await run(`fill ${x + 1} -60 ${z} ${x + 3} -58 ${z} air`);
    await run(`setblock ${x} ${Y} ${z} dispenser[${facing}]`);
    for (const [slot, potion] of (saved ?? []).entries()) await run(`item replace block ${x} ${Y} ${z} container.${slot} with ${argument(version, potion)}`);
  }
}

/** Every row at once, one shot after another. */
async function shootInJava(java: JavaServer): Promise<Record<string, Outcome>> {
  const results = new Map(rows.map(({name}): [string, Shot[]] => [name, []]));
  const each = async (of: typeof rows, kind: string) => { for (const {index} of of) await java.exec(`function probe:${kind}${index}`); };
  await each(rows, "fill");
  await javaTicks(java, 20);
  for (let shot = 0; ; shot++) {
    const shooting = rows.filter(({shots = 1}) => shots > shot), waiting = new Set(shooting);
    if (!shooting.length) break;
    await each(shooting, "target");
    await javaTicks(java, 5);
    await each(shooting, "on");
    const seen = new Map<string, Shot>();
    for (let tick = 0; tick < 40 && waiting.size; tick++) {
      await javaTicks(java, 1);
      for (const row of waiting) {
        const sel = `@e[tag=target${row.index},limit=1]`, health = await java.exec(`data get entity ${sel} Health`);
        if (/No entity/.test(health)) { seen.set(row.name, {gone: true}); waiting.delete(row); continue; }
        const list = await java.exec(`data get entity ${sel} active_effects`);
        const {effects: read} = potionEffects(parseSnbt(/: \[/.test(list) ? value(list) : "[]") as Parameters<typeof potionEffects>[0]), left = parseFloat(value(health));
        seen.set(row.name, {gone: false, health: left, effects: read.map(({type, amplifier, duration}): [string, number, number] => [type, amplifier, duration]).sort()});
        if (left && (read.length || left !== 20)) waiting.delete(row);
      }
    }
    for (const [name, result] of seen) results.get(name)!.push(result);
    await each(shooting, "off");
    await javaTicks(java, 10);
  }
  const outcomes: Record<string, Outcome> = {};
  for (const {name, x, z} of rows) {
    const items = await java.exec(`data get block ${x} ${Y} ${z} Items`);
    if (!items.includes("block data")) throw Error(`${name}: ${items}`);
    outcomes[name] = {shots: sorted(results.get(name)!), left: (parseSnbt(value(items)) as {value: unknown[]}).value.length};
  }
  return outcomes;
}

const probe = `
import { system, world } from "@minecraft/server";
import * as main from "./main.js";
const rows = ${JSON.stringify(rows.map(({name, index, x, z, shots = 1}) => ({name, index, x, z, shots})))};
const call = id => { const source = "function " + id; return main.session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id, tag: false}}]}}); };
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:dispensers") return;
 try {
  const dim = world.getDimension("overworld");
  while (!main.session || !dim.getBlock({x: 8, y: -60, z: 6}) || !dim.getBlock({x: 40, y: -60, z: 40})) await system.waitTicks(1);
  await system.waitTicks(10);
  await Promise.all(rows.map(async ({name, index, x, z, shots}) => {
   const near = {location: {x: x + 2, y: -59, z: z + 0.5}, maxDistance: 2.5, tags: ["target" + index]}, results = [];
   call("probe:fill" + index);
   await system.waitTicks(20);
   for (let shot = 0; shot < shots; shot++) {
    call("probe:target" + index);
    await system.waitTicks(5);
    const [mob] = dim.getEntities(near);
    if (!mob) throw Error(name + ": no target");
    call("probe:on" + index);
    let result = {gone: false};
    for (let tick = 0; tick < 40; tick++) {
     await system.waitTicks(1);
     if (!mob.isValid) { result = {gone: true}; break; }
     const health = mob.getComponent("minecraft:health").currentValue, effects = mob.getEffects().map(e => [e.typeId.replace("minecraft:", ""), e.amplifier, e.duration]).sort();
     result = {gone: false, health, effects};
     if (health && (effects.length || health !== 20)) break;
    }
    results.push(result);
    call("probe:off" + index);
    await system.waitTicks(10);
    if (mob.isValid) mob.remove();
   }
   const box = dim.getBlock({x, y: -59, z}).getComponent("minecraft:inventory").container;
   console.warn("DISPENSER " + JSON.stringify({name, shots: results, left: box.size - box.emptySlotsCount}));
  }));
  console.warn("DISPENSERS_DONE");
 } catch (e) { console.warn("DISPENSERS_ERROR " + e + e.stack); }
});
`;

type Recorded = Record<string, Record<string, Outcome>>;
const read = (): Recorded => { try { return JSON.parse(readFileSync(golden, "utf8")) as Recorded; } catch { return {}; } };

it.each(["1.20.4", fixedJavaVersion])("gives the custom effects of potions that a dispenser shoots as Java %s does (#1805)", async version => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === version)!);
  const runtime = legacy(version) ? await scenarioJavaVersion({version}, true) : undefined, pack = datapack(version);
  const work = mkdtempSync(join(tmpdir(), "je2be-dispensers-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    const java = await startScenarioJava(pack, runtime);
    let recorded: Record<string, Outcome>;
    try {
      await java.exec("tick freeze");
      for (const rule of ["doMobSpawning", "doDaylightCycle", "minecraft:spawn_mobs", "minecraft:advance_time"]) await java.exec(`gamerule ${rule} false`);
      await java.exec("forceload add 0 0 47 47");
      await javaTicks(java, 5);
      await loadScenarioDatapack(java, pack, [], runtime);
      await buildJava(java, version);
      await java.dump({});
      cpSync(java.worldDirectory, input, {recursive: true});
      recorded = await shootInJava(java);
    } finally { await java.stop(); }
    if (process.env.JE2BE_RECORD) writeFileSync(golden, JSON.stringify({...read(), [version]: recorded}, null, 1) + "\n");
    expect(recorded).toEqual(read()[version]);

    const report = convertWorld(input, converted, {java: runtime?.runtime.java ?? paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(collectWarnings(report).filter(({what, detail}) => /potion/.test(`${what} ${detail}`))).toEqual([]);
    const dir = join(converted, "behavior_packs/je2be_init"), manifestPath = join(dir, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(dir, "scripts/probe.js"), probe);
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    const results: Record<string, Outcome> = {};
    try {
      bds.console("scriptevent probe:dispensers run");
      const line = await bds.waitForLog(l => /DISPENSERS_(DONE|ERROR)/.test(l), 60_000, "dispensers");
      for (const l of bds.log) {
        const found = l.split("DISPENSER {")[1];
        if (found) { const {name, shots, left} = JSON.parse("{" + found) as Outcome & {name: string}; results[name] = {shots: sorted(shots), left}; }
      }
      expect(line, bds.log.slice(-15).join("\n")).not.toContain("DISPENSERS_ERROR");
    } finally { await bds.stop(); }
    if (process.env.JE2BE_DISPENSERS_OUT) writeFileSync(`${process.env.JE2BE_DISPENSERS_OUT}-${version}.json`, JSON.stringify({recorded, results}, null, 1));
    const rounded = ({shots, left}: Outcome) => ({left, shots: shots.map(({effects: list, ...rest}) => ({...rest, effects: list?.map(([id, amplifier]) => [id, amplifier])}))});
    for (const [name, outcome] of Object.entries(recorded)) {
      expect(rounded(results[name]!), name).toEqual(rounded(outcome));
      // The probe may see an effect a tick or two later than Java.
      for (const [shot, {effects: list}] of outcome.shots.entries()) for (const [index, [id, , duration]] of (list ?? []).entries()) {
        expect(Math.abs(results[name]!.shots[shot]!.effects![index]![2] - duration), `${name} ${id}, Java ${duration}`).toBeLessThanOrEqual(3);
      }
    }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
