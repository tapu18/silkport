import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, createDataPack, jsonLines, layFloorSource } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";
import { entityStructure } from "../summon-types/structures.ts";
import { area, bedrockIds, cases, copied, place, samples } from "./cases.ts";

// #1213: how the projectiles that `summon` refuses move and hit. JE2BE_PROJECTILE_RECORD=1 rewrites results.bedrock.json.
const resultsFile = new URL("./results.bedrock.json", import.meta.url);
const structures = Object.fromEntries(Object.values(bedrockIds).filter(type => !copied.includes(type) && type !== "splash_potion").map(type => [type, entityStructure({ name: type, type })]));

const script = `
import { system, world } from "@minecraft/server";
${layFloorSource}
const cases = ${JSON.stringify(cases.map((c, i) => ({ ...c, bedrock: bedrockIds[c.type], ...place(i), height: c.y })))}, samples = ${JSON.stringify(samples)}, structures = ${JSON.stringify(Object.keys(structures))};
const out = (name, value) => console.warn("SHOT_ROW " + JSON.stringify({name, value}));
const round = n => Math.round(n * 1e3) / 1e3, dim = () => world.getDimension("overworld");
function spawn(type, at) {
  if (!structures.includes(type)) return dim().spawnEntity("minecraft:" + type, at);
  const near = {type: "minecraft:" + type, location: at, maxDistance: 3}, before = new Set(dim().getEntities(near).map(e => e.id));
  world.structureManager.place("je2be:" + type, dim(), {x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z)}, {includeBlocks: false});
  const entity = dim().getEntities(near).find(e => !before.has(e.id));
  entity.teleport(at);
  return entity;
}
async function shoot({name, bedrock, x, height: y, z, motion, victim}) {
  const pig = victim && dim().spawnEntity("minecraft:pig", {x: x + victim[0] + .5, y: victim[1], z: z + .5});
  pig?.addEffect("slowness", 9999, {amplifier: 200, showParticles: false});
  const wall = name.endsWith("wall");
  if (wall) for (let dy = 0; dy < 3; dy++) for (let dz = -1; dz < 2; dz++) dim().setBlockType({x: x + 4, y: -59 + dy, z: z + dz}, "minecraft:stone");
  const entity = spawn(bedrock, {x: x + .5, y, z: z + .5}), path = {};
  entity.clearVelocity();
  if (motion) entity.applyImpulse({x: motion[0], y: motion[1], z: motion[2]});
  let last = 0;
  for (const at of samples) {
    if (at > last) await system.waitTicks(at - last);
    last = at;
    if (!entity.isValid) { path[at] = null; break; }
    const p = entity.location, v = entity.getVelocity();
    path[at] = {at: [p.x - x, p.y, p.z - z].map(round), motion: [v.x, v.y, v.z].map(round)};
  }
  await system.waitTicks(${samples.at(-1)} - last);
  const left = dim().getEntities({location: {x, y: -59, z}, volume: {x: 7, y: 20, z: 1}, excludeTypes: ["minecraft:pig"]}).map(e => e.typeId.slice(10));
  const blocks = wall && [0, 1, 2].flatMap(dy => [-1, 0, 1].map(dz => dim().getBlock({x: x + 4, y: -59 + dy, z: z + dz}).typeId)).filter(id => id === "minecraft:stone").length;
  const fire = [-59, -58].some(y => dim().getBlock({x: x + 3, y, z}).typeId === "minecraft:fire");
  out(name, {path, left, ...(pig && {health: pig.isValid ? pig.getComponent("minecraft:health").currentValue : null, effects: pig.isValid ? pig.getEffects().map(e => e.typeId).filter(id => !/slowness/.test(id)) : null}), ...(fire && {fire}), ...(wall && {wall: blocks})});
}
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "probe:shoot") return;
  (async () => {
    dim().runCommand("gamerule domobspawning false");
    for (let x = 0; x <= ${area.x}; x += 32) for (let z = 0; z <= ${area.z}; z += 32) await layFloor(dim(), "fill " + [x, -60, z, Math.min(x + 31, ${area.x}), -60, Math.min(z + 31, ${area.z})].join(" ") + " stone");
    await system.waitTicks(2);
    await Promise.all(cases.map(c => shoot(c).catch(e => out(c.name, String(e)))));
  })().catch(e => out("error", e + e.stack)).finally(() => console.warn("SHOT_DONE"));
});
`;

it("moves and hits with the projectiles that summon refuses", async () => {
  const pack = createDataPack(structures);
  try {
    const path = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.modules.push({ type: "script", language: "javascript", entry: "scripts/main.js", uuid: crypto.randomUUID(), version: [0, 1, 0] });
    manifest.dependencies = [{ module_name: "@minecraft/server", version: SCRIPT_API_VERSION }];
    writeFileSync(path, JSON.stringify(manifest));
    for (const dir of ["scripts", "entities"]) mkdirSync(join(pack, dir));
    writeFileSync(join(pack, "scripts/main.js"), script);
    for (const type of copied) writeFileSync(join(pack, `entities/${type}.json`), readFileSync(new URL(`../../packages/runtime-host/pack/entities/${type}.json`, import.meta.url)));
    const bds = await BedrockServer.start({ behaviorPacks: [pack], tickingArea: [0, 0, area.x, area.z] });
    try {
      bds.console("scriptevent probe:shoot x");
      await bds.waitForLog(line => line.includes("SHOT_DONE"), 60_000, "probe");
    } finally { await bds.stop(); }
    expect(bds.log.filter(line => /ERROR.*(?:fireball|skull)/.test(line))).toEqual([]);
    const rows = Object.fromEntries(jsonLines<{ name: string; value: unknown }>(bds.log, "SHOT_ROW").map(({ name, value }) => [name, value]).sort());
    if (process.env.JE2BE_PROJECTILE_RECORD) writeFileSync(resultsFile, "{\n" + Object.entries(rows).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n") + "\n}\n");
    // An eye of ender flies toward a point that Bedrock picks, and a hit has random parts, so the test compares only who still exists when.
    const fate = (all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).filter(([name]) => name.endsWith("still")).map(([name, value]) => [name, Object.entries((value as { path?: object }).path ?? {}).map(([tick, state]) => state ? tick : `gone ${tick}`)]));
    expect(fate(rows)).toEqual(fate(JSON.parse(readFileSync(resultsFile, "utf8"))));
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 120_000);
