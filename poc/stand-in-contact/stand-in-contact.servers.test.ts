// #1768. Records with JE2BE_RECORD=1: three runs of each edition. Otherwise one run is compared with what all three agreed on.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { JavaServer } from "@je2be/bridge";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { buildConvertedWorld } from "../../packages/bridge/src/scenario/run.ts";
import { addRunner, runBedrock } from "./bedrock.ts";
import { javaDatapack, runJava } from "./java.ts";
import { functions, GRID, GRID2, players, YARD, type Run } from "./layout.ts";
import { combine, settle, summarize, type Record3 } from "./summary.ts";

const recording = process.env.JE2BE_RECORD === "1";
const setup = ["gamerule spawn_mobs false", "gamerule mob_griefing false"];

async function check(edition: "java" | "bedrock", run: () => Promise<Run>): Promise<void> {
  const file = new URL(`./results.${edition}.json`, import.meta.url);
  const runs: Run[] = [];
  for (let i = 0; i < (recording ? 3 : 1); i++) runs.push(await run());
  // The places and speeds, which are too many to keep.
  if (process.env.CONTACT_RAW) writeFileSync(`${process.env.CONTACT_RAW}.${edition}.json`, JSON.stringify(runs));
  if (recording) {
    const rows = Object.entries(combine(runs.map(summarize))).map(([row, cells]) => `  ${JSON.stringify(row)}: ${JSON.stringify(cells)}`);
    writeFileSync(file, `{\n${rows.join(",\n")}\n}\n`);
  } else {
    const recorded = JSON.parse(readFileSync(file, "utf8")) as Record3;
    expect(settle(summarize(runs[0]!), recorded)).toEqual(recorded);
  }
}

it("Java's stand-ins take part in the world as recorded", () => check("java", async () => {
  const java = await startScenarioJava(javaDatapack, undefined, options => JavaServer.startCarpet({...options, forceload: [...GRID]}));
  try {
    for (const area of [GRID2, YARD]) await java.exec(`forceload add ${area.join(" ")}`);
    for (const command of setup) await java.exec(command);
    await loadScenarioDatapack(java, javaDatapack, []);
    await java.exec("tick unfreeze");
    for (const {name, at} of players) await java.spawnFakePlayer(name, at);
    return await runJava(java);
  } finally { await java.stop(); }
}), 900_000);

it("Bedrock's stand-ins take part in the world as recorded", async () => {
  const datapack = {functions: Object.fromEntries(Object.entries(functions).filter(([id]) => !id.startsWith("p:java_")))};
  const {work, world} = await buildConvertedWorld({description: "", setup, datapack, actions: [], observe: {}}, []);
  try {
    addRunner(world);
    await check("bedrock", () => runBedrock(world));
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 900_000);
