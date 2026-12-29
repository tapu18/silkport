// #1901: the world for the real client loads without content errors, and a simulated player can press the candidates in it.
// JE2BE_RECORD=1 writes results.json.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { createSimulatedPlayerPack } from "../../packages/bridge/src/simulated-player.ts";
import { AREA, candidates, cell, FLOOR, NEAR, position, text } from "./candidates.ts";
import { buildWorld } from "./world.ts";

const contentErrors = (log: readonly string[]) => log.filter(line => /^\[[^\]]+ (ERROR|WARN)\]\s+\[[^\]]+\]/.test(line) || /^\[[^\]]+\]\s*\[(error|warning)\]/i.test(line));
const presses = candidates.filter(({kind}) => kind === "interaction").flatMap(one => ["素手", "色ガラス"].map((hand, slot) => {
  const {x, y, z} = cell(one);
  return {number: one.number, hand, slot, stand: {x: x + 0.5, y: FLOOR, z: z + NEAR + 0.5}, look: {x: x + 0.5, y: y + 0.5, z: z + 0.5}};
}));
const driver = `
import {system, world, Direction, GameMode} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:press") return;
  try {
    const bot = spawnSimulatedPlayer({x: 14.5, y: ${FLOOR}, z: 9.5, dimension: world.getDimension("overworld")}, "LooksBot", GameMode.Adventure);
    await system.waitTicks(40);
    for (const {number, hand, slot, stand, look} of ${JSON.stringify(presses)}) {
      bot.teleport(stand);
      bot.selectedSlotIndex = slot;
      bot.lookAtLocation(look);
      await system.waitTicks(10);
      console.log("PRESS " + JSON.stringify({number, hand, mode: bot.getGameMode(), item: bot.getComponent("minecraft:inventory").container.getItem(slot)?.typeId ?? null}));
      bot.interact();
      await system.waitTicks(5);
      if (slot !== 1) continue;
      // interact() never places a block, so use the glass on the wall behind the candidate.
      console.log("PRESS " + JSON.stringify({number, hand: "壁に色ガラスを使う", mode: bot.getGameMode(), item: bot.getComponent("minecraft:inventory").container.getItem(slot)?.typeId ?? null}));
      bot.useItemInSlotOnBlock(slot, {x: Math.floor(look.x), y: Math.floor(look.y), z: 0}, Direction.South, {x: 0.5, y: 0.5, z: 1});
      await system.waitTicks(5);
    }
  } catch (error) { console.log("PRESS " + JSON.stringify({error: String(error)})); }
  console.log("PRESS_END");
});
`;

let work: string, world: string;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "je2be-looks-test-"));
  world = join(work, "world");
  await buildWorld(join(work, "looks.mcworld"));
  execFileSync("python3", ["-I", "-c", "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", join(work, "looks.mcworld"), world]);
});
afterAll(() => rmSync(work, {recursive: true, force: true}));

it("loads as handed over, with every candidate and its number in place", async () => {
  const bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: AREA});
  try {
    await bds.waitTicks(40);
    bds.console("scriptevent poc_looks:report");
    await bds.waitForLog(line => line.includes('LOOKS {"report"'), 30_000, "report");
    const [{report}] = jsonLines<{report: {number: number; found: unknown[]; sign: string}[]}>(bds.log, "LOOKS") as [{report: {number: number; found: unknown[]; sign: string}[]}];
    expect(report).toEqual(candidates.map(one => {
      const {x, y, z} = position(one);
      return {number: one.number, found: one.nothing ? [] : [{at: [x, y, z], nameTag: one.kind === "text_display" ? text(one) : ""}], sign: expect.stringContaining(`${one.number} 番`)};
    }));
    expect(contentErrors(bds.log)).toEqual([]);
  } finally { await bds.stop(); }
});

it("shows the number of what a simulated player presses, with a bare hand and with glass", async () => {
  const pack = createSimulatedPlayerPack(["unused"], true);
  let bds: BedrockServer | undefined;
  try {
    const manifest = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
    writeFileSync(join(pack, manifest.modules[0].entry), driver);
    bds = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, behaviorPacks: [pack], tickingArea: AREA});
    bds.console("scriptevent probe:press");
    await bds.waitForLog(line => line.includes("PRESS_END"), 60_000, "presses");
    const results: Record<string, Record<string, string[]>> = {};
    let current: string[] = [];
    for (const line of bds.log) {
      const [press] = jsonLines<{error?: string; number: number; hand: string; mode: string; item: string | null}>([line], "PRESS");
      if (press) {
        expect(press.error).toBeUndefined();
        expect([press.mode, press.item]).toEqual(["Adventure", press.hand === "素手" ? null : "minecraft:red_stained_glass"]);
        (results[press.number] ??= {})[press.hand] = current = [];
      }
      const [event] = jsonLines<{pressed?: number; held?: string; signals?: string[]; placed?: number; respawned?: number}>([line], "LOOKS");
      if (event?.pressed !== undefined) current.push(`pressed ${event.pressed} ${event.held} (${event.signals})`);
      if (event?.placed !== undefined) current.push(`placed ${event.placed}`);
      if (event?.respawned !== undefined) current.push(`respawned ${event.respawned}`);
    }
    const file = new URL("./results.json", import.meta.url);
    if (process.env.JE2BE_RECORD === "1") writeFileSync(file, JSON.stringify(results, null, 2) + "\n");
    else expect(results).toEqual(JSON.parse(readFileSync(file, "utf8")));
  } finally { await bds?.stop(); rmSync(pack, {recursive: true, force: true}); }
});
