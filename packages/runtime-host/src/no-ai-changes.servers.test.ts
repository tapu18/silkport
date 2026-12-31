// #2042: what Bedrock begins on a mob by itself and `NoAI` stops in Java: turning into another mob (in water, in powder snow,
// out of the nether), the fuse of a creeper, and an enderman's teleports and stolen blocks. Each has a control without the flag.
// no-ai-held.servers.test.ts has the movement and the attacks of every type, the scenario datapack/noai-changes the Java side.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { CommandParser, serializeCommandIR, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";
import { early } from "./no-ai-strays.ts";

const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const ir = (line: string) => { const parsed = parser.parse(line); if (!parsed.ok) throw Error(`${line}: ${parsed.error.message}`); return serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: toCommandIR(line, parsed.nodes)}); };

/** `fill`: what the mob stands in, `floor`: what it stands on, `player`: whether a creeper has one next to it. */
type Case = {name: string; type: string; fill?: string; floor?: string; player?: true; charged?: true; free?: true};
const cases: Case[] = [
  ...["zombie", "husk"].map(type => ({name: `${type}_water`, type, fill: "water"})),
  ...["skeleton", "zombie", "husk", "drowned"].map(type => ({name: `${type}_snow`, type, fill: "powder_snow"})),
  ...["piglin", "piglin_brute", "hoglin"].map(type => ({name: type, type})),
  {name: "creeper", type: "creeper", player: true as const},
  {name: "charged", type: "creeper", player: true as const, charged: true as const},
].flatMap(one => [one, {...one, name: `free_${one.name}`, free: true as const}]);
for (const n of [1, 2, 3, 4]) cases.push({name: `enderman_${n}`, type: "enderman", floor: "grass_block"});
const pens = cases.map((one, n) => ({...one, x: 4 + (n % 8) * 8, z: 4 + Math.floor(n / 8) * 8}));
const stopped = pens.filter(({free}) => !free).map(({name}) => name);

const observer = `
import {strays} from "./early.js";
import {GameMode, system, world} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
import {session, deserializeCommandIR} from "./main.js";
const pens = ${JSON.stringify(pens)}, stopped = ${JSON.stringify(stopped)};
const release = ${JSON.stringify(["creeper", "charged"].map(name => ir(`data merge entity @e[tag=${name},limit=1] {NoAI:0b}`)))};
const dim = () => world.getDimension("overworld");
const out = (kind, row) => console.warn("CHANGE_TEST " + JSON.stringify({kind, ...row}));
const one = tag => dim().getEntities({tags: [tag]})[0];
const heal = () => { for (const e of dim().getEntities()) e.getComponent("minecraft:health")?.resetToMaxValue(); };
/** What each mob without the flag turned into. The new mob has no tag. */
const became = {};
world.afterEvents.entitySpawn.subscribe(({entity, cause}) => {
  if (cause !== "Transformed" || !entity.isValid) return;
  const {x, z} = entity.location, pen = pens.find(pen => Math.abs(pen.x - x) < 4 && Math.abs(pen.z - z) < 4);
  if (pen) (became[pen.name] ??= []).push(entity.typeId.slice("minecraft:".length));
});
let players = 0;
const guests = () => pens.filter(({player}) => player).map(({x, z}) => spawnSimulatedPlayer({dimension: dim(), x: x + 1.5, y: 88, z: z + 0.5}, "guest" + players++, GameMode.Survival));
/** The type and the place of each stopped mob at the end, how far it was from there before it was put back, and whether it shook. */
async function watch(ticks) {
  const mobs = stopped.map(tag => ({tag, e: one(tag), shook: 0}));
  for (const {tag, e} of mobs) if (e) strays.push({tag, e, from: e.location, most: 0});
  for (let i = 0; i < ticks; i++) { await system.waitTicks(1); heal(); for (const mob of mobs) if (mob.e?.isValid && mob.e.hasComponent("minecraft:is_shaking")) mob.shook++; }
  const most = Object.fromEntries(strays.splice(0).map(({tag, most}) => [tag, most]));
  return Object.fromEntries(mobs.map(({tag, e, shook}) => [tag, {type: e?.isValid ? e.typeId : null, most: most[tag] ?? null, shook}]));
}
const ops = {
  async first() {
    for (const {name, charged} of pens) if (charged) one(name)?.triggerEvent("minecraft:become_charged");
    guests();
    const mobs = await watch(1000);
    let grass = 0;
    for (const {x, z, floor} of pens) if (floor) for (let dx = -3; dx <= 2; dx++) for (let dz = -3; dz <= 2; dz++) if (dim().getBlock({x: x + dx, y: 87, z: z + dz}).typeId === "minecraft:grass_block") grass++;
    out("held", {mobs, became, exploded: pens.filter(({player, name}) => player && !one(name)).map(({name}) => name), grass});
  },
  async second() {
    guests();
    out("restarted", {mobs: await watch(200)});
    // The players have been next to the creepers all the time, so Bedrock does not light them again by itself.
    for (const line of release) session.execute(deserializeCommandIR(line).document.ir);
    await system.waitTicks(60);
    out("released", {left: ["creeper", "charged"].filter(tag => one(tag))});
  },
};
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "test:changes") return;
  (async () => {
    while (!session || !stopped.every(one)) await system.waitTicks(1);
    await ops[message]();
    out("done", {});
  })().catch(error => out("error", {error: String(error) + error.stack}));
});`;

it("keeps a stopped mob from turning into another, blowing up and teleporting, over a restart, and lets a creeper go on", async () => {
  const setup = pens.flatMap(({x, z, fill, floor, type, name, free}) => [
    `fill ${x - 4} 86 ${z - 4} ${x + 3} 93 ${z + 3} stone`, `fill ${x - 3} 88 ${z - 3} ${x + 2} 91 ${z + 2} air`,
    ...(floor ? [`fill ${x - 3} 87 ${z - 3} ${x + 2} 87 ${z + 2} ${floor}`] : []), ...(fill ? [`fill ${x - 3} 88 ${z - 3} ${x + 2} 90 ${z + 2} ${fill}`] : []),
    `summon ${type} ${x - 1}.5 88 ${z}.5 {${free ? "" : "NoAI:1b,"}PersistenceRequired:1b,Tags:["${name}"]}`,
  ]);
  const {work, world, report} = await buildConvertedWorld({
    id: "no-ai-changes", description: "", setup: ["gamerule spawn_mobs false", "difficulty normal", "time set midnight", "gamerule advance_time false", ...setup], actions: [], observe: {},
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
    bds = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, tickingArea: [0, 0, 63, 63]});
    const measure = async (step: string) => {
      const from = bds!.log.length;
      bds!.console(`scriptevent test:changes ${step}`);
      await expect.poll(() => bds!.log.slice(from).some(line => /CHANGE_TEST .*"kind":"(?:done|error)"/.test(line)), {timeout: 120_000, interval: 100}).toBe(true);
      const rows = Object.fromEntries(jsonLines<Record<string, any>>(bds!.log.slice(from), "CHANGE_TEST").map(({kind, ...row}) => [kind, row]));
      console.log(step, JSON.stringify(rows));
      expect(rows.error).toBeUndefined();
      return rows;
    };
    const kept = (mobs: Record<string, {type: string | null; most: number | null; shook: number}>) => {
      for (const {name, type, free} of pens) if (!free) {
        expect(mobs[name], name).toMatchObject({type: `minecraft:${type}`, shook: 0});
        expect(mobs[name]!.most, name).toBeLessThanOrEqual(0.05);
      }
    };
    const {held} = await measure("first");
    kept(held.mobs);
    expect(held.grass).toBe(4 * 36);
    // Without the flag, each of them changes by then.
    expect(Object.keys(held.became).sort()).toEqual(pens.filter(({free, player}) => free && !player).map(({name}) => name).sort());
    expect(held.exploded).toEqual(["free_creeper", "free_charged"]);
    bds = await bds.restart();
    const {restarted, released} = await measure("second");
    kept(restarted.mobs);
    expect(released.left).toEqual([]);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 300_000);
