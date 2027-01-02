// 26.4 で関数が読み込まれなくなる条件と、効果のタグを、固定版の Java で記録する（#2191）。
import { readFileSync, rmSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { JavaServer } from "./java.ts";
import { functionsOf, macros, writeUnloadedPack } from "./unloaded-functions/cases.ts";
import { convertCases, keptFunctions } from "./unloaded-functions/convert.ts";
import { earlierVersions } from "./unloaded-functions/versions.ts";

const golden = new URL("./unloaded-functions/java.json", import.meta.url);

it("records which functions Java does not load or cannot call", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-unloaded-"));
  let java: JavaServer | undefined;
  try {
    writeUnloadedPack(pack);
    java = await JavaServer.start({ datapacks: [pack] });
    const score = async (holder: string) => Number(/has (-?\d+)/.exec(await java!.exec(`scoreboard players get ${holder} ran`))?.[1] ?? 0);
    /** What a command stores as its result and success, -1 where it stores nothing. */
    const stored = async (command: string) => {
      await java!.exec("scoreboard players set #r ran -1");
      await java!.exec("scoreboard players set #s ran -1");
      await java!.exec(`execute store result score #r ran store success score #s ran run ${command}`);
      return [await score("#r"), await score("#s")];
    };
    for (const command of ["scoreboard objectives add ran dummy", "setblock 10 -59 8 chest", "summon armor_stand 8 -59 8 {Tags:[self]}", "summon pig 8 -59 12 {Tags:[target],NoAI:1b}"]) await java.exec(command);
    const notRun: string[] = [];
    for (const id of Object.keys(functionsOf())) {
      await java.exec(`execute as @e[tag=self] at @s run function t:${id}${macros[id] ? ` ${macros[id].values}` : ""}`);
      if (!await score(id)) notRun.push(id);
    }
    const before = [await score("plain")];
    await java.exec("function #t:with_unloaded");
    const tagRuns = await score("plain") - before[0]!;
    const effects = async () => [...(await java!.exec("data get entity @e[tag=target,limit=1] active_effects")).matchAll(/id: "([^"]+)"/g)].map(match => match[1]!).sort();
    // Without an end, whether a tick passed between two commands does not matter.
    const give = (effect: string) => stored(`effect give @e[tag=target] ${effect}`);
    const pair = { given: await effects(), endless: await give("#t:pair infinite 1"), again: await give("#t:pair infinite 1"), stronger: await give("minecraft:speed infinite 2"),
      partly: await give("#t:pair infinite 2"), cleared: await stored("effect clear @e[tag=target] #t:pair"), left: await effects() };
    const direct = Object.fromEntries(await Promise.all(["loot replace block 10 -59 8 container.0 loot t:plain", "loot replace block 10 -59 8 container.0 loot t:apply_bonus"].map(async command => [command, await java!.exec(command)])));
    const result = { notRun, tagRuns, effectTag: pair, direct };
    if (process.env.UPDATE_GOLDEN) writeFileSync(golden, `${JSON.stringify(result, null, 1)}\n`);
    expect(result).toEqual(JSON.parse(readFileSync(golden, "utf8")));
  } finally {
    await java?.stop();
    rmSync(pack, { recursive: true, force: true });
  }
}, 180_000);

const earlier = new URL("./unloaded-functions/java-earlier.json", import.meta.url);

for (const version of earlierVersions) it(`records which functions Java ${version} does not load or cannot call (#2249)`, async () => {
  const grammar = await setupJavaGrammar(javaGrammarSources().find(source => source.version === version)!);
  const pack = mkdtempSync(join(tmpdir(), "je2be-unloaded-"));
  let java: JavaServer | undefined;
  try {
    writeUnloadedPack(pack, grammar);
    java = await JavaServer.start({ datapacks: [pack], runtime: { java: grammar.java, serverDirectory: grammar.serverDirectory } });
    // A table that the version cannot read would count as a missing one.
    expect(java.log.filter(line => /Couldn't parse|Parsing error|Couldn't read/.test(line) && !/mob_effect|broken/.test(line))).toEqual([]);
    for (const command of ["scoreboard objectives add ran dummy", "setblock 10 -59 8 chest", "summon armor_stand 8 -59 8 {Tags:[self]}", "summon pig 8 -59 12 {Tags:[target],NoAI:1b}"]) await java.exec(command);
    const notRun: string[] = [];
    for (const id of Object.keys(functionsOf(version))) {
      await java.exec(`execute as @e[tag=self] at @s run function t:${id}${macros[id] ? ` ${macros[id].values}` : ""}`);
      if (!/has [1-9]/.test(await java.exec(`scoreboard players get ${id} ran`))) notRun.push(id);
    }
    const all = JSON.parse(readFileSync(earlier, "utf8")) as Record<string, unknown>;
    if (process.env.UPDATE_GOLDEN) writeFileSync(earlier, `${JSON.stringify({ ...all, [version]: notRun }, null, 1)}\n`);
    else expect(notRun).toEqual(all[version]);
    // With the grammar and the files of the version itself.
    const kept = keptFunctions(convertCases(grammar));
    expect(Object.keys(functionsOf(version)).filter(id => !macros[id] && !kept.includes(id))).toEqual(notRun.filter(id => !macros[id]));
  } finally {
    await java?.stop();
    rmSync(pack, { recursive: true, force: true });
  }
}, 180_000);
