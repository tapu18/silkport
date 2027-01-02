// #2185: a player who leaves while a breeze's charge touches them. Bedrock tells of such a hit some ticks late, and ends with an
// uncaught exception if the player is gone by then and a script listens to `projectileHitEntity`, as the runtime does.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

const ROUNDS = 40, pens = Array.from({length: 12}, (_, n) => ({x: 4 + n * 8, z: 4}));
const observer = `
import {GameMode, system, world} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
import "./main.js";
const dim = () => world.getDimension("overworld"), charges = new Map();
world.afterEvents.entitySpawn.subscribe(({entity}) => { if (entity.isValid && entity.typeId === "minecraft:breeze_wind_charge_projectile") charges.set(entity.id, {entity, age: 0}); });
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "test:leave") return;
  let names = 0, left = 0, late = 0;
  const pens = ${JSON.stringify(pens)}.map(({x, z}, n) => ({x, back: 0, leave: 3 + n % 6, at: {x: x + 1.5, y: 88, z: z + 0.5}, breeze: dim().spawnEntity("minecraft:breeze", {x: x - 0.5, y: 88, z: z + 0.5})}));
  for (let tick = 0; tick < 1000 && left < ${ROUNDS}; tick++) {
    for (const pen of pens) {
      if (pen.breeze.isValid) pen.breeze.getComponent("minecraft:health").resetToMaxValue();
      if (pen.player?.isValid) pen.player.getComponent("minecraft:health").resetToMaxValue();
      else if (tick >= pen.back) pen.player = spawnSimulatedPlayer({dimension: dim(), ...pen.at}, "leaver" + names++, GameMode.Survival);
    }
    await system.waitTicks(1);
    for (const [id, charge] of charges) {
      if (!charge.entity.isValid) { charges.delete(id); continue; }
      charge.age++;
      const {x, y, z} = charge.entity.location, pen = pens.find(pen => Math.abs(pen.x - x) < 4);
      if (charge.age < pen?.leave || !pen?.player?.isValid) continue;
      if (Math.hypot(x - pen.player.location.x, z - pen.player.location.z) < 1.5) late++;
      pen.player.remove();
      pen.back = tick + 20;
      pen.leave = 3 + (pen.leave + 2) % 6;
      left++;
    }
  }
  await system.waitTicks(20);
  console.warn("LEAVE_TEST " + JSON.stringify({left, late}));
});`;

it("keeps the server up when players leave while a breeze's charge touches them", async () => {
  const {work, world} = await buildConvertedWorld({
    id: "wind-charge-leave", description: "", setup: ["gamerule spawn_mobs false", "gamerule mob_griefing false", "difficulty normal", "forceload add 0 0 95 15",
      ...pens.flatMap(({x, z}) => [`fill ${x - 4} 87 ${z - 4} ${x + 3} 96 ${z + 3} stone`, `fill ${x - 3} 88 ${z - 3} ${x + 2} 95 ${z + 2} air`])],
    actions: [], observe: {},
  }, []);
  let bds: BedrockServer | undefined;
  try {
    const pack = join(world, "behavior_packs/je2be_init"), file = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(join(pack, "scripts/observer.js"), observer);
    manifest.modules.find((module: {type: string}) => module.type === "script").entry = "scripts/observer.js";
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    writeFileSync(file, JSON.stringify(manifest));
    bds = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, tickingArea: [0, 0, 95, 15]});
    bds.console("scriptevent test:leave x");
    await bds.waitForLog(line => line.includes("LEAVE_TEST"), 90_000, "the players to leave");
    const [result] = jsonLines<{left: number; late: number}>(bds.log, "LEAVE_TEST");
    console.log(JSON.stringify(result));
    expect(result!.left).toBeGreaterThanOrEqual(ROUNDS);
    expect(result!.late).toBeGreaterThanOrEqual(ROUNDS / 2);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 240_000);
