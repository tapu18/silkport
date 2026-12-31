import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";

// setRotation・teleport・tp で書いた向きと、getRotation で読める向きの関係（#803）。結果は results.json（JE2BE_ROTATION_RECORD=1 で取り直す）。
// yawLost は書いた float と違うヨーの数、yaw・pitch は下の wrapped と違う数。
// 牛は AI が自分で向きを変えるので、20 tick 後の比較（kept）には入れない（#2039）。

const probe = `
import { system, world } from "@minecraft/server";
import "./runtime.js";
const f = Math.fround;
const wrapped = angle => { const turned = f(f(angle) + 180) % 360; return f((turned < 0 ? f(turned + 360) : turned) - 180); };
let seed = 803;
const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const values = [[33.3, 12.7], [-45.000003814697266, -17.443849563598633], [45.5, -30.25], [0.1, 0.1], [1e-6, -1e-6], [179.99999, 88.9], [180, 0], [-180, 0], [270, 45], [400.3, 5], [-1000.3, -5]];
for (let i = 0; i < 300; i++) values.push([f(random() * 360 - 180), f(random() * 177 - 88.5)]);
const text = value => value.toFixed(20);
const ways = {
  setRotation: (e, y, x) => e.setRotation({x, y}),
  teleport: (e, y, x) => e.teleport(e.location, {rotation: {x, y}}),
  tryTeleport: (e, y, x) => e.tryTeleport(e.location, {keepVelocity: true, rotation: {x, y}}),
  tp: (e, y, x) => e.runCommand("tp @s ~ ~ ~ " + text(y) + " " + text(x)),
  rotated: (e, y, x) => e.runCommand("execute rotated " + text(y) + " " + text(x) + " run tp @s ~ ~ ~ ~ ~"),
};
const types = ["je2be:marker", "je2be:item_display", "je2be:text_display", "je2be:block_display", "je2be:interaction", "minecraft:armor_stand", "minecraft:cow", "minecraft:minecart"];
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:rotation") return;
  try {
    const overworld = world.getDimension("overworld"), kept = [];
    for (const [n, type] of types.entries()) {
      let entity;
      try { entity = overworld.spawnEntity(type, {x: 4.5 + n * 2, y: 100, z: 8.5}); } catch (error) { console.log("ROTATION " + JSON.stringify({type, error: String(error)})); continue; }
      for (const [way, turn] of Object.entries(ways)) {
        let yaw = 0, pitch = 0, sample, yawLost = 0;
        for (const [y, x] of values) {
          turn(entity, y, x);
          const read = entity.getRotation(), same = [read.y === wrapped(y), read.x === wrapped(x)];
          if (read.y !== f(y)) yawLost++;
          if (!same[0]) yaw++;
          if (!same[1]) pitch++;
          if (!sample && !(same[0] && same[1])) sample = {wrote: [y, x], read: [read.y, read.x], model: [wrapped(y), wrapped(x)]};
        }
        console.log("ROTATION " + JSON.stringify({type, way, values: values.length, yawLost, yaw, pitch, ...(sample && {sample})}));
        await system.waitTicks(1);
      }
      if (type === "minecraft:cow") continue;
      entity.setRotation({x: 12.7, y: 33.3});
      kept.push([type, entity, entity.getRotation()]);
    }
    await system.waitTicks(20);
    for (const [type, entity, before] of kept) { const after = entity.isValid && entity.getRotation(); console.log("ROTATION_KEPT " + JSON.stringify({type, before: [before.y, before.x], after: after && [after.y, after.x]})); }
  } catch (error) { console.log("ROTATION " + JSON.stringify({error: String(error), stack: error.stack})); }
  console.log("ROTATION_DONE");
});
`;

it("reads the rotation that was written, wrapped in 32-bit arithmetic", async () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-rotation-"));
  try {
    writeInitPack(root);
    const pack = join(root, "behavior_packs", "je2be_init"), main = join(pack, "scripts", "main.js");
    renameSync(main, join(pack, "scripts", "runtime.js"));
    writeFileSync(main, probe);
    const bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true});
    try {
      await expect.poll(async () => (await bds.exec("fill 0 99 0 31 99 31 stone")).result?.successCount, {timeout: 20_000}).toBe(1);
      bds.console("scriptevent probe:rotation");
      await bds.waitForLog(line => line.includes("ROTATION_DONE"), 60_000, "rotation");
      const result = {written: jsonLines(bds.log, "ROTATION"), kept: jsonLines(bds.log, "ROTATION_KEPT")}, file = new URL("results.json", import.meta.url);
      if (process.env.JE2BE_ROTATION_RECORD === "1") writeFileSync(file, `{\n${Object.entries(result).map(([key, rows]) => `  "${key}": [\n${rows.map(row => `    ${JSON.stringify(row)}`).join(",\n")}\n  ]`).join(",\n")}\n}\n`);
      expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
      expect(result.written).toHaveLength(40);
      for (const row of result.written) expect(row).toMatchObject({yaw: 0, pitch: 0});
    } finally { await bds.stop(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
});
