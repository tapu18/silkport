import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { convertWorld, DEFAULT_CHUNKER_FORMAT, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { BedrockServer } from "./bedrock.ts";
import { JavaServer } from "./java.ts";
import { paths } from "./paths.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";

const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as { java: { version: string }; chunker: { version: string } };
const x = 4096;
const z = -4096;
const pos = [x, -60, z];

async function expectRunning(bds: BedrockServer) {
  const reset = await bds.exec("scoreboard players set counter far 0");
  expect(reset.result?.successCount).toBe(1);
  await expect.poll(async () => {
    const {result} = await bds.request<{objective: string; scores: {participant: string; score: number}[]}[]>("scores");
    return result?.find(objective => objective.objective === "far")?.scores.find(score => score.participant === "counter")?.score ?? 0;
  }, { timeout: 10_000 }).toBeGreaterThan(0);
}

it("restores Java's saved forceload after Chunker drops it, including on BDS restart", async () => {
  const java = await JavaServer.start({ enableCommandBlock: true, forceload: [x, z, x, z] });
  const source = java.worldDirectory;
  try {
    await java.exec("scoreboard objectives add far dummy");
    await java.exec("scoreboard players set counter far 0");
    expect(await java.exec(`setblock ${x} -60 ${z} minecraft:repeating_command_block[facing=east]{Command:"scoreboard players add counter far 1",auto:1b}`))
      .toContain("Changed the block");
    await expect.poll(() => java.exec("scoreboard players get counter far"), { timeout: 10_000 })
      .toMatch(/counter has [1-9]\d*/);
  } finally { await java.stop(); }

  const work = mkdtempSync(join(paths.servers, "saved-forceload-"));
  const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
  try {
    const baseline = join(work, "baseline");
    execFileSync(paths.java, ["-jar", chunkerJar, "-i", source, "-f", DEFAULT_CHUNKER_FORMAT, "-o", baseline], { timeout: 120_000 });
    let bds = await BedrockServer.start({ world: baseline, tickingArea: false });
    try {
      bds.console("tickingarea list all-dimensions");
      await bds.waitForLog(line => /no ticking areas/i.test(line), 10_000, "Chunker output has no ticking areas");
      expect((await bds.request<boolean>("loaded", {pos})).result).toBe(false);
    } finally { await bds.stop(); }

    const converted = join(work, "converted");
    const report = convertWorld(source, converted, {
      java: paths.java, chunkerJar,
      rewrite: { commandsJson: paths.commandsReport, blocksJson: paths.blocksReport, mappingsJson: paths.mappings },
    });
    expect(report.savedForceload).toEqual({areas: 1, scheduled: 1, omitted: [], errors: []});
    bds = await BedrockServer.start({ world: converted, worldSettings: "preserve", tickingArea: false });
    try {
      await expectRunning(bds);
      bds = await bds.restart();
      await expectRunning(bds);
    } finally { await bds.stop(); }
  } finally { rmSync(work, { recursive: true, force: true }); }
});

// #1960: the saved chunks (256..259, -256) lose three to `forceload remove`, then the last to `remove all`.
it("removes saved chunks with forceload remove, and keeps them removed after a restart", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === config.java.version)!);
  const results = ["inside", "across", "again"];
  const datapack = { functions: {
    "test:part": [
      "execute store result score inside removed run forceload remove 4112 -4096 4128 -4096",
      "execute store result score across removed run forceload remove 4144 -4096 4200 -4000",
      "execute store result score again removed run forceload remove 4112 -4096 4200 -4096",
    ],
    "test:all": ["forceload remove all"],
    // `je2be:run` runs in a command callback, which cannot write the world. A scheduled function runs in the tick.
    "test:start_part": ["schedule function test:part 1t"],
    "test:start_all": ["schedule function test:all 1t"],
  } };
  const java = await startScenarioJava(datapack);
  const source = java.worldDirectory;
  const expected: Record<string, number> = {};
  try {
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("scoreboard objectives add removed dummy");
    await java.exec("forceload remove all");
    const add = () => java.exec(`forceload add ${x} ${z} ${x + 63} ${z}`);
    await add();
    await java.exec("function test:part");
    for (const name of results) expected[name] = Number(/has (-?\d+)/.exec(await java.exec(`scoreboard players get ${name} removed`))?.[1]);
    expect(await java.exec("forceload query")).toMatch(/\[256, -256\]/);
    await java.exec("scoreboard players reset * removed");
    await java.exec("forceload remove all");
    await add();
    await java.exec("execute in minecraft:the_nether run forceload add 800 800");
    await expect.poll(() => java.exec(`execute if loaded ${x} -60 ${z}`), { timeout: 10_000 }).toContain("Test passed");
    expect(await java.exec(`summon minecraft:armor_stand ${x + 8} -60 ${z + 8} {Tags:["kept"]}`)).toContain("Summoned");
  } finally { await java.stop(); }
  expect(expected).toEqual({ inside: 2, across: 1, again: 0 });

  const work = mkdtempSync(join(paths.servers, "saved-forceload-remove-"));
  try {
    const converted = join(work, "converted");
    const report = convertWorld(source, converted, { java: paths.java, chunkerJar: join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`) });
    expect(report.savedForceload).toEqual({ areas: 2, scheduled: 5, omitted: [], errors: [] });
    let bds = await BedrockServer.start({ world: converted, worldSettings: "preserve", tickingArea: false });
    const loaded = async () => {
      const chunks = [];
      for (let i = 0; i < 4; i++) chunks.push((await bds.request<boolean>("loaded", { pos: [x + i * 16, -60, z] })).result);
      return [...chunks, (await bds.request<boolean>("loaded", { pos: [800, 60, 800], dimension: "nether" })).result];
    };
    const settles = (chunks: boolean[]) => expect.poll(loaded, { timeout: 20_000, interval: 500 }).toEqual(chunks);
    // A function without `return` has no result, which the command reports as a failure.
    const run = (id: string) => bds.exec(`je2be:run "${id}" 0 0 0 0 0 1 overworld`);
    const kept = async () => expect((await bds.exec("tag @e[tag=kept] add seen")).result?.successCount ?? 0).toBe(1);
    const restart = async () => {
      bds = await bds.restart();
      // The nether area is made last.
      await expect.poll(async () => (await loaded()).at(-1), { timeout: 20_000 }).toBe(true);
    };
    try {
      await settles([true, true, true, true, true]);
      await run("test:start_part");
      await settles([true, false, false, false, true]);
      const { result } = await bds.request<{ objective: string; scores: { participant: string; score: number }[] }[]>("scores");
      const scores = result?.find(({ objective }) => objective === "removed")?.scores.map(({ participant, score }) => [participant, score]) ?? [];
      expect(Object.fromEntries(scores)).toEqual(expected);
      await kept();
      await restart();
      await settles([true, false, false, false, true]);
      await run("test:start_all");
      await settles([false, false, false, false, true]);
      await restart();
      expect(await loaded()).toEqual([false, false, false, false, true]);
    } finally { await bds.stop(); }
  } finally { rmSync(work, { recursive: true, force: true }); }
});
