// #1954: the rotation of mobs with `NoAI` over a restart, when a Bedrock script turns them, and after the flag is gone, when the
// runtime must leave it alone. The scenario datapack/noai-rotation compares the ways to turn them with Java.
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

const types = ["pig", "villager", "goat"];
/** `s`: saved with the rotation, `t`: turned by a function. */
const tags = types.flatMap(type => [`s_${type}`, `t_${type}`]);
const saved = [30, -60], turned = [-70, 90], scripted = [100, 25];

/** Loaded before the runtime. It reads the rotation that Bedrock's own entity tick left, before the runtime writes it again. */
const early = `
import {system, world} from "@minecraft/server";
export const seen = {};
system.runInterval(() => {
  for (const tag of ${JSON.stringify(tags)}) { const e = world.getDimension("overworld").getEntities({tags: [tag]})[0]; if (e) { const {x, y} = e.getRotation(); seen[tag] = [y, x]; } }
}, 1);`;
const observer = `
import {seen} from "./early.js";
import {system, world} from "@minecraft/server";
import {registerRewrite, session} from "./main.js";
const tags = ${JSON.stringify(tags)}, out = (kind, row) => console.warn("FACING_TEST " + JSON.stringify({kind, ...row}));
const one = tag => world.getDimension("overworld").getEntities({tags: [tag]})[0];
const angles = () => Object.fromEntries(tags.map(tag => { const {x, y} = one(tag).getRotation(); return [tag, [y, x]]; }));
const pitches = () => tags.map(tag => seen[tag][1]);
registerRewrite("test", ["t:script"], {functions: {"t:script": () => { for (const tag of tags) one(tag).setRotation({x: ${scripted[1]}, y: ${scripted[0]}}); }}});
const ops = {
  async first() { await system.waitTicks(40); out("held", {angles: angles()}); },
};
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "test:facing") return;
  (async () => {
    while (!session || !tags.every(one)) await system.waitTicks(1);
    if (message === "released") {
      const flags = tags.map(tag => one(tag).getDynamicProperty("je2be:no_ai_rotation") === undefined);
      for (const tag of tags) one(tag).setRotation({x: -60, y: 30});
      const rows = [];
      for (let i = 0; i < 12; i++) { await system.waitTicks(1); rows.push(pitches()); }
      out("released", {flags, rows});
    } else await ops[message]();
    out("done", {});
  })().catch(error => out("error", {error: String(error) + error.stack}));
});`;

it("keeps the rotation of mobs with NoAI over a restart, and leaves it alone once the flag is gone", async () => {
  const {work, world} = await buildConvertedWorld({
    id: "test/no-ai-rotation", description: "", actions: [], observe: {},
    setup: ["gamerule spawn_mobs false", "scoreboard objectives add n dummy",
      ...tags.map((tag, i) => `summon ${tag.slice(2)} ${4 + 4 * i}.5 -60 4.5 {NoAI:1b,PersistenceRequired:1b,Rotation:[${saved.map(n => `${n}f`)}],Tags:["${tag}"]}`)],
    datapack: {functions: {
      "t:turn": types.map(type => `execute as @e[tag=t_${type}] at @s run tp @s ~ ~ ~ ${turned.join(" ")}`),
      "t:script": ["say replaced by the script"],
      "t:release": tags.map((tag, i) => i % 2 ? `data remove entity @e[tag=${tag},limit=1] NoAI` : `data merge entity @e[tag=${tag},limit=1] {NoAI:0b}`),
      "t:tick": ["execute if score #do n matches 1 run function t:turn", "execute if score #do n matches 2 run function t:release", "execute if score #do n matches 3 run function t:script", "scoreboard players set #do n 0"],
    }, functionTags: {"minecraft:tick": {values: ["t:tick"]}}},
  }, []);
  let bds: BedrockServer | undefined;
  try {
    const pack = join(world, "behavior_packs/je2be_init"), file = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(join(pack, "scripts/early.js"), early);
    writeFileSync(join(pack, "scripts/observer.js"), observer);
    appendFileSync(join(pack, "scripts/datapacks.js"), 'datapacks.bedrock = ["t:script"];\n');
    manifest.modules[0].entry = "scripts/observer.js";
    writeFileSync(file, JSON.stringify(manifest));
    bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 31, 15]});
    const measure = async (step: string) => {
      const from = bds!.log.length;
      bds!.console(`scriptevent test:facing ${step}`);
      await expect.poll(() => bds!.log.slice(from).some(line => /FACING_TEST .*"kind":"(?:done|error)"/.test(line)), {timeout: 60_000, interval: 100}).toBe(true);
      const rows = Object.fromEntries(jsonLines<Record<string, any>>(bds!.log.slice(from), "FACING_TEST").map(({kind, ...row}) => [kind, row]));
      console.log(step, JSON.stringify(rows));
      expect(rows.error).toBeUndefined();
      return rows;
    };
    const both = Object.fromEntries(tags.map(tag => [tag, tag.startsWith("s_") ? saved : turned]));
    const command = async (n: number) => { await bds!.exec(`scoreboard players set #do n ${n}`); };
    await measure("first");
    await command(1);
    expect((await measure("first")).held.angles).toEqual(both);
    bds = await bds.restart();
    expect((await measure("first")).held.angles).toEqual(both);
    // The rotation that a Bedrock implementation of a function gave stays too.
    await command(3);
    expect((await measure("first")).held.angles).toEqual(Object.fromEntries(tags.map(tag => [tag, scripted])));
    await command(2);
    await new Promise(resolve => setTimeout(resolve, 500));
    const {released} = await measure("released");
    expect(released.flags).toEqual(tags.map(() => true));
    // Bedrock turns the pitch back again. A mob that looks around can have another one at any time, but not the given one.
    for (const [i, tag] of tags.entries()) expect(released.rows.slice(6).map((row: number[]) => row[i]), tag).not.toContain(-60);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 300_000);
