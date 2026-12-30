import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, jsonLines } from "@je2be/bridge";
import { INIT_LOG_MARK } from "@je2be/converter";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// #1848: what clicks, hits, a TNT and the loss of the wall do to frames with and without Fixed, saved and summoned, in Java and in
// the converted world on BDS. JE2BE_RECORD=1 rewrites the record of Java.
const xs = {saved_fixed: 2, summoned_fixed: 8, saved_loose: 14, summoned_loose: 20, boom: 36, unheld: 52} as const;
type Case = keyof typeof xs;
const clicked = ["saved_fixed", "summoned_fixed", "saved_loose", "summoned_loose"] as const;
const summon = (name: Case) => `summon item_frame ${xs[name]} -56 8 {${name === "saved_fixed" ? "" : `Tags:["${name}"],`}Facing:2b,Item:{id:"minecraft:clock",count:1}${name.endsWith("loose") ? "" : ",Fixed:1b"}}`;
const start = Object.keys(xs).filter(name => name.startsWith("summoned")).map(name => summon(name as Case));
const setup = ["gamerule spawn_mobs false", "fill 0 -58 0 60 -58 20 obsidian", ...Object.values(xs).map(x => `setblock ${x} -56 9 obsidian`),
  ...Object.keys(xs).filter(name => !name.startsWith("summoned")).map(name => summon(name as Case))];

/** `turned` only with an item. `out` counts the clocks on the ground and those that the player picked up. */
interface Seen { item: string | null; turned: number | null; out: number }
type Result = {steps: Record<string, Record<string, Seen>>; creative: boolean; boom: {frames: number; item: string | null; out: number}; unheld: {frames: number; out: number}};
const golden = new URL("./fixed-frames.java.json", import.meta.url);

async function javaResult(): Promise<Result> {
  const java = await JavaServer.startCarpet(), bot = "FrameBot";
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const count = async (selector: string) => Number(/count: (\d+)/i.exec(await java.exec(`execute if entity ${selector}`))?.[1] ?? 0);
  const at = (x: number) => `@e[type=item_frame,x=${x},y=-56,z=8,dx=0,dy=0,dz=0]`;
  const out = async () => await count('@e[type=item,nbt={Item:{id:"minecraft:clock"}}]') + Number(/(\d+)/.exec(await java.exec(`clear ${bot} clock 0`))?.[1] ?? 0);
  const itemOf = async (x: number) => /"minecraft:(\w+)"/.exec(await java.exec(`data get entity ${at(x).replace("]", ",limit=1]")} Item.id`))?.[1] ?? null;
  const see = async (x: number): Promise<Seen> => {
    const item = await itemOf(x);
    return {item, turned: item === null ? null : Number(/: (\d+)b/.exec(await java.exec(`data get entity ${at(x).replace("]", ",limit=1]")} ItemRotation`))?.[1]), out: await out()};
  };
  try {
    await java.exec("forceload add 0 0 63 31");
    for (const command of [...setup, ...start]) await java.exec(command);
    await java.spawnFakePlayer(bot, [2.5, -57, 6.5]);
    const act = async (action: string) => { await java.exec(`player ${bot} ${action} once`); await pause(500); };
    const steps: Result["steps"] = {};
    for (const name of clicked) {
      const x = xs[name], seen: Record<string, Seen> = {};
      await java.exec(`tp ${bot} ${x + 0.5} -57 6.5 0 0`);
      for (const mode of name.endsWith("fixed") ? ["adventure", "survival"] : ["survival"]) {
        await java.exec(`gamemode ${mode} ${bot}`);
        await java.exec(`item replace entity ${bot} weapon.mainhand with stick`);
        await pause(300);
        seen[`${mode}.before`] = await see(x);
        await act("use"); seen[`${mode}.click`] = await see(x);
        await act("attack"); seen[`${mode}.hit`] = await see(x);
        if (name.endsWith("fixed")) { await act("attack"); seen[`${mode}.again`] = await see(x); }
      }
      await java.exec("kill @e[type=item]");
      await java.exec(`clear ${bot}`);
      await java.exec(`item replace entity ${bot} weapon.mainhand with emerald`);
      await act("use");
      seen.insert = {...await see(x), turned: null};
      await java.exec(`clear ${bot}`);
      steps[name] = seen;
    }
    await java.exec(`tp ${bot} ${xs.saved_fixed + 0.5} -57 6.5 0 0`);
    await java.exec(`gamemode creative ${bot}`);
    await act("attack");
    const creative = await count(at(xs.saved_fixed)) > 0;
    await java.exec("kill @e[type=item]");
    await java.exec(`clear ${bot}`);
    await java.exec(`summon tnt ${xs.boom}.5 -57 6.5 {fuse:1}`);
    await java.exec(`setblock ${xs.unheld} -56 9 air`);
    await pause(6000);
    return {steps, creative, boom: {frames: await count("@e[tag=boom]"), item: await itemOf(xs.boom), out: await count("@e[type=item]")}, unheld: {frames: await count("@e[tag=unheld]"), out: await count("@e[type=item]")}};
  } finally { await java.stop(); }
}

const probe = `
import { BlockPermutation, Direction, GameMode, ItemStack, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
const xs = ${JSON.stringify(xs)}, wait = n => system.waitTicks(n);
async function run() {
  const dim = world.getDimension("overworld");
  const place = main.session.execute({source: "function probe:start", context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", parser: "minecraft:function", start: 9, end: 20, value: {kind: "resource", id: "probe:start", tag: false}}]}});
  if (place.status !== "executed") throw Error("start failed " + JSON.stringify(place));
  // A comparator behind the wall gives the rotation of the item, which the API does not have, as the power of the wire.
  for (const x of Object.values(xs).slice(0, 4)) {
    for (const z of [10, 11]) dim.getBlock({x, y: -57, z}).setType("minecraft:stone");
    dim.getBlock({x, y: -56, z: 11}).setType("minecraft:redstone_wire");
    dim.getBlock({x, y: -56, z: 10}).setPermutation(BlockPermutation.resolve("minecraft:unpowered_comparator", {"minecraft:cardinal_direction": "north"}));
  }
  const player = spawnSimulatedPlayer({dimension: dim, x: 2.5, y: -57, z: 6.5}, "FrameBot", GameMode.Survival);
  await wait(25);
  const inv = player.getComponent("minecraft:inventory").container, bare = id => id.replace("minecraft:", "");
  const ground = () => dim.getEntities({type: "minecraft:item"}).map(e => e.getComponent("minecraft:item").itemStack);
  const count = (stacks, id) => stacks.filter(s => s && (!id || s.typeId === id)).reduce((n, s) => n + s.amount, 0);
  const itemOf = x => {
    const block = dim.getBlock({x, y: -56, z: 8}), id = block.typeId === "minecraft:frame" ? block.getItemStack(1, true)?.typeId : undefined;
    return id && id !== "minecraft:frame" ? bare(id) : null;
  };
  const see = x => {
    const item = itemOf(x);
    return {item, turned: item === null ? null : dim.getBlock({x, y: -56, z: 11}).permutation.getState("redstone_signal") - 1,
      out: count([...ground(), ...Array.from({length: inv.size}, (_, i) => inv.getItem(i))], "minecraft:clock")};
  };
  const clear = () => { for (const e of dim.getEntities({type: "minecraft:item"})) e.remove(); inv.clearAll(); };
  const goTo = async x => { player.teleport({x: x + 0.5, y: -57, z: 6.5}, {facingLocation: {x: x + 0.5, y: -55.5, z: 8.9}}); await wait(5); };
  const use = async x => { player.useItemInSlotOnBlock(0, {x, y: -56, z: 8}, Direction.North, {x: 0.5, y: 0.5, z: 0.9}); await wait(8); };
  const hit = async (x, ticks) => { player.breakBlock({x, y: -56, z: 8}, Direction.North); await wait(ticks); player.stopBreakingBlock(); await wait(8); };
  const steps = {};
  for (const name of ${JSON.stringify(clicked)}) {
    const x = xs[name], seen = {}, fixed = name.endsWith("fixed");
    await goTo(x);
    for (const mode of fixed ? ["adventure", "survival"] : ["survival"]) {
      player.setGameMode(mode === "survival" ? GameMode.Survival : GameMode.Adventure);
      inv.setItem(0, new ItemStack("minecraft:stick"));
      await wait(3);
      seen[mode + ".before"] = see(x);
      await use(x); seen[mode + ".click"] = see(x);
      await hit(x, 1); seen[mode + ".hit"] = see(x);
      // Long enough to break an empty frame.
      if (fixed) { await hit(x, 30); seen[mode + ".again"] = see(x); }
    }
    clear();
    inv.setItem(0, new ItemStack("minecraft:emerald"));
    await wait(3);
    await use(x);
    seen.insert = {...see(x), turned: null};
    clear();
    steps[name] = seen;
  }
  await goTo(xs.saved_fixed);
  player.setGameMode(GameMode.Creative);
  await wait(3);
  await hit(xs.saved_fixed, 1);
  const creative = dim.getBlock({x: xs.saved_fixed, y: -56, z: 8}).typeId === "minecraft:frame";
  clear();
  // The fuse takes 80 ticks.
  dim.spawnEntity("minecraft:tnt", {x: xs.boom + 0.5, y: -57, z: 6.5});
  dim.getBlock({x: xs.unheld, y: -56, z: 9}).setType("minecraft:air");
  await wait(120);
  const frames = tag => dim.getEntities({tags: [tag]}).length, out = count(ground());
  const result = {steps, creative, boom: {frames: frames("boom"), item: itemOf(xs.boom), out}, unheld: {frames: frames("unheld"), out}};
  player.disconnect();
  return result;
}
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:fixed") return;
  try { console.warn("FIXED_FRAMES " + JSON.stringify(await run())); } catch (error) { console.warn("FIXED_FRAMES " + JSON.stringify({error: String(error) + error.stack})); }
});
`;

it("keeps fixed frames from players as Java does, and leaves the others to them", async () => {
  const expected = await javaResult();
  if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, JSON.stringify(expected, null, 2) + "\n");
  expect(expected).toEqual(JSON.parse(readFileSync(golden, "utf8")));
  // Only these compare something: the fixed frames keep the clock through all of it, and the others turn, lose it and take another item.
  for (const [name, seen] of Object.entries(expected.steps)) {
    const all = Object.values(seen);
    if (name.endsWith("fixed")) expect(all.every(({item, turned, out}) => item === "clock" && !turned && out === 0), name).toBe(true);
    else expect(all.map(({item, turned}) => [item, turned]), name).toEqual([["clock", 0], ["clock", 1], [null, null], ["emerald", null]]);
  }

  const {work, world} = await buildConvertedWorld({description: "", setup, datapack: {functions: {"probe:start": start}}, actions: [], observe: {}}, []);
  let bds: BedrockServer | undefined;
  try {
    const pack = join(world, "behavior_packs/je2be_init"), file = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(join(pack, "scripts/probe.js"), probe);
    manifest.modules[0].entry = "scripts/probe.js";
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    writeFileSync(file, JSON.stringify(manifest));
    bds = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, tickingArea: [0, 0, 63, 31]});
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    bds.console("scriptevent probe:fixed");
    await bds.waitForLog(line => line.includes("FIXED_FRAMES {"), 90_000, "fixed frames");
    const actual = jsonLines<Result & {error?: string}>(bds.log, "FIXED_FRAMES")[0]!;
    expect(actual.error, bds.log.join("\n")).toBeUndefined();
    expect(actual).toEqual(expected);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 300_000);
