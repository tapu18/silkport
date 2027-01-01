import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BedrockServer } from "@je2be/bridge";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { createDataPack, jsonLines } from "../../packages/bridge/src/poc-kit.ts";
import { craftResult } from "../../packages/bridge/src/scenario/runtime-host/recipe-crafted.ts";

const file = fileURLToPath(new URL("./results.json", import.meta.url));

it("measures what Bedrock shows of damage and jumps (#2055)", async () => {
  const pack = createDataPack();
  try {
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules.push({type: "script", language: "javascript", uuid: randomUUID(), version: [0, 1, 0], entry: "scripts/main.js"});
    manifest.dependencies = [{module_name: "@minecraft/server", version: "beta"}, {module_name: "@minecraft/server-gametest", version: "beta"}];
    writeFileSync(manifestPath, JSON.stringify(manifest));
    await build({
      entryPoints: [fileURLToPath(new URL("./probe.ts", import.meta.url))], outfile: join(pack, "scripts/main.js"),
      bundle: true, format: "esm", external: ["@minecraft/server", "@minecraft/server-gametest"],
    });
    const bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true});
    try {
      expect((await bds.exec("tickingarea add 0 -64 0 63 -40 47 statistics")).ok).toBe(true);
      bds.console("scriptevent je2be:score_statistics");
      const done = await bds.waitForLog(line => line.includes("STATISTIC_DONE"), 60_000, "statistics probe");
      expect(done).not.toContain("ERROR");
      const course = JSON.parse(done.split("STATISTIC_DONE ")[1]!) as {stepped: number; water: string; ceiling: string};
      expect(course.stepped).toBeGreaterThan(-59.6);
      expect(course).toMatchObject({water: "minecraft:water", ceiling: "minecraft:stone"});
      const results = Object.fromEntries(jsonLines<{name: string; value: unknown}>(bds.log, "STATISTIC").map(({name, value}) => [name, value]));
      console.log(JSON.stringify(results));
      if (process.env.JE2BE_RECORD === "1") writeFileSync(file, JSON.stringify(results, null, 1) + "\n");
      expect(results).toEqual(JSON.parse(readFileSync(file, "utf8")));
    } finally { await bds.stop(); }
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 120_000);

it("gives Java's statistics from the recorded values, except for kill, resistance and furnaces (#2055)", () => {
  const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as T;
  type Scores = Record<string, Record<string, number>>;
  const java = read<{players: Scores; crafted: Scores}>("./results.java.json");
  const bedrock = read<Record<string, {after: number[]; health: number; dry: number}>>("./results.json");
  expect(Object.keys(bedrock).sort()).toEqual(Object.keys(java.players).sort());
  for (const [name, {after, health, dry}] of Object.entries(bedrock)) {
    const {damage_taken = 0, damage_absorbed = 0, jump = 0} = java.players[name]!;
    if (name.startsWith("jump ")) expect(dry, name).toBe(jump);
    // Java does not count what `kill` takes.
    else if (name === "damage kill") expect([damage_taken, health]).toEqual([0, 20]);
    else expect([Math.round(health * 10), Math.round((after.reduce((a, b) => a + b, 0) - health) * 10)], name).toEqual([damage_taken, damage_absorbed]);
  }
  // A connected client's crafts in Bedrock (poc/recipe-crafted/client.ts), times what one craft gives.
  const crafts = read<Scores>("../recipe-crafted/results.client.json");
  const counters: Record<string, string> = {"minecraft:stick": "stick", "minecraft:crafting_table": "table", "probe:shaped": "shaped", "probe:shapeless": "shapeless"};
  for (const [trial, scores] of Object.entries(java.crafted)) {
    const [recipe, item, count] = craftResult(trial);
    expect((crafts[trial]![counters[recipe]!] ?? 0) * count, trial).toBe(scores[item] ?? 0);
  }
  expect([java.crafted.furnace, crafts.furnace]).toEqual([{stone: 1}, {}]);
});
