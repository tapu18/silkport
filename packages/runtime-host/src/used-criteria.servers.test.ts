import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, paths, rewriteResources } from "@je2be/bridge";
import { collectWarnings, convertWorld, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { withBot } from "../../../poc/tellraw-click/java-client.ts";
import { bedrockTrial, short, tables } from "../../../poc/used-items/blocks.ts";
import { actFunctions, javaActor } from "../../../poc/used-items/java-act.ts";
import { general, special, type Trial } from "../../../poc/used-items/trials.ts";

// #2054: minecraft.used criteria of a converted world count the same actions as in Java, and the functions of the next tick see it.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const bot = "UsedBot", eaten = ["apple", "potion", "honey_bottle"];
const trials: Record<string, Trial> = {...general, ...special(tables.items.map(row => short(row.javaId)), eaten)};
const steps = Object.entries({
  air: ["egg", "snowball", "splash_potion", "ender_pearl", "carrot_on_a_stick", "warped_fungus_on_a_stick", "iron_chestplate", "spyglass", "apple", "stone"],
  again: ["goat_horn", "carrot_on_a_stick"], reel: ["fishing_rod"],
  eat: eaten, eat_creative: ["apple"], eat_stopped: ["apple"],
  shoot: ["bow", "trident"], shoot_nothing: ["bow"], shoot_early: ["bow"], throw_early: ["trident"],
  totem: ["totem_of_undying"],
  // Bedrock has other IDs for some, and the ID of one block for the item of another.
  on_stone: ["stone", "oak_sign", "redstone", "cobblestone_stairs", "stone_stairs", "snow", "snow_block", "stick", "cow_spawn_egg", "apple"],
  on_stone_creative: ["stone"],
  on_liquid: ["lily_pad"], boats: ["oak_boat"], scoop: ["bucket"],
  till: ["iron_hoe"], strip: ["iron_axe"], ignite: ["flint_and_steel"], grow: ["bone_meal"], grow_nothing: ["bone_meal"], rail: ["minecart"],
  jukebox: ["music_disc_cat"], shelf: ["egg"], pot: ["dandelion"], chest: ["stone", "egg"], composter: ["apple"], cook: ["beef"],
  dig_stone: ["iron_pickaxe", "stone_pickaxe", "iron_axe", "wooden_sword", "shears", "stick"], dig_torch: ["iron_pickaxe"], dig_creative: ["iron_pickaxe"],
  attack: ["iron_pickaxe", "stone_pickaxe", "iron_sword", "mace", "shears", "stick"], attack_creative: ["iron_sword"], attack_break: ["iron_sword"], damage: ["iron_sword"],
}).flatMap(([name, ids]) => ids.map(id => ({id, name, trial: trials[name]!})));
const items = [...new Set(steps.map(({id}) => id))].sort();
const objective = (id: string) => `u${items.indexOf(id)}`, objectives = items.map(objective);
/** The last reader of a value keeps it, so the first one that sees a new value is recorded. */
const read = (phase: string) => objectives.flatMap(name => [
  `execute if score #seen t matches 1 unless score ${bot} ${name} = ${bot} old_${name} run data modify storage probe:seen phases append value "${phase}"`,
  `scoreboard players operation ${bot} old_${name} = ${bot} ${name}`]);
const datapack = {functions: {
  ...actFunctions(bot),
  "probe:init": ["scoreboard objectives add t dummy", "scoreboard players set #seen t 1", "data modify storage probe:seen phases set value []",
    ...items.flatMap(id => [`scoreboard objectives add ${objective(id)} minecraft.used:minecraft.${id}`, `scoreboard objectives add old_${objective(id)} dummy`,
      `scoreboard players set ${bot} ${objective(id)} 5`, `scoreboard players set ${bot} old_${objective(id)} 5`])],
  "probe:tick": [...read("tick"), "schedule function probe:sched 1t"],
  "probe:sched": read("schedule"),
  "probe:block": read("block"),
}, functionTags: {"minecraft:tick": {values: ["probe:tick"]}}};
type Added = Record<string, number>;

it("counts used items of a converted world as Java does", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-used-"));
  try {
    const input = join(work, "java"), converted = join(work, "converted");
    const server = await startScenarioJava(datapack);
    const java: Added[] = [];
    let phases: string[];
    try {
      const run = (command: string) => server.exec(command);
      await loadScenarioDatapack(server, {functions: datapack.functions}, []);
      await run("function probe:init");
      await run('setblock 14 -60 14 repeating_command_block{auto:1b,Command:"function probe:block"}');
      // The tick tag starts after the world is saved, in Java and in the copy to convert.
      await loadScenarioDatapack(server, datapack, []);
      await server.dump({});
      cpSync(server.worldDirectory, input, {recursive: true});
      phases = await withBot(server, bot, undefined, async client => {
        const act = await javaActor(server, client, bot, eaten);
        const values = async () => {
          const list = await run(`scoreboard players list ${bot}`);
          return objectives.map(name => Number(new RegExp(`\\[${name}\\]: (-?\\d+)`).exec(list)![1]));
        };
        for (const {id, trial} of steps) {
          const before = await values();
          await act(id, trial, async () => {});
          java.push(Object.fromEntries((await values()).flatMap((value, i) => value === before[i] ? [] : [[objectives[i]!, value - before[i]!]])));
        }
        await new Promise(resolve => setTimeout(resolve, 200));
        return ((await server.dump({storage: true})).storage!["probe:seen"] as {phases: string[]}).phases;
      });
    } finally { await server.stop(); }
    const named = (added: Added[]) => added.map((one, i) => `${steps[i]!.name} ${steps[i]!.id}: ${Object.entries(one).map(([name, value]) => `${items[Number(name.slice(1))]} +${value}`).join(", ") || "0"}`);
    console.log("JAVA " + JSON.stringify(named(java)));
    // Every kind of action is there with something that counts.
    expect(java.filter(one => Object.keys(one).length).length).toBeGreaterThan(35);
    expect(new Set(phases)).toEqual(new Set(["tick"]));

    const report = convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(collectWarnings(report).filter(({code}) => code.includes("CRITERION"))).toEqual([]);
    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const bedrockItem = (id: string) => short(tables.items.find(row => row.javaId === `minecraft:${id}`)!.bedrockId);
    await build({entryPoints: [fileURLToPath(new URL("../../../poc/used-items/converted-probe.ts", import.meta.url))], outfile: join(pack, "scripts/probe.js"), bundle: true, format: "esm", external: ["@minecraft/*", "./main.js"],
      define: {STEPS: JSON.stringify(steps.map(({id, name, trial}) => ({id: bedrockItem(id), trial: bedrockTrial(name, trial)}))), OBJECTIVES: JSON.stringify(objectives), BOT: JSON.stringify(bot)}});
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 31 0 31 used_probe");
      bds.console("scriptevent probe:used run");
      const line = await bds.waitForLog(l => /USED_(RESULT|FAILED)/.test(l), 150_000, "used criteria");
      expect(line).not.toContain("USED_FAILED");
      const actual = JSON.parse(line.split("USED_RESULT ")[1]!) as {added: Added[]; phases: string[]; total: number[]; projected: number[]; persisted: number[]; criteria: string[]};
      console.log("BDS " + JSON.stringify(jsonLines(bds.log, "USED_EVENTS")));
      expect(bds.log.filter(l => l.includes("[je2be]") && /stopped|failed/.test(l))).toEqual([]);
      expect(named(actual.added)).toEqual(named(java));
      expect(actual.phases).toEqual(phases);
      expect(actual.projected).toEqual(actual.total);
      expect(actual.persisted).toEqual(actual.total);
      expect(actual.criteria).toEqual(items.map(id => `minecraft.used:minecraft.${id}`));
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 400_000);
