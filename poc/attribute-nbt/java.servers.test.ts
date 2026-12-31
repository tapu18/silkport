// #1206: how Java reads `attributes` of a summon: missing and invalid parts, repeated IDs, the health it starts with,
// and the older forms on the versions that had them. JE2BE_ATTRIBUTE_RESULTS=1 rewrites results.java.json.
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { JavaServer } from "@je2be/bridge";
import { javaGrammarSources, setupJavaGrammar } from "@je2be/converter";

const resultsFile = new URL("./results.java.json", import.meta.url);
const UUID = "[I;1,2,3,4]";
/** The NBT after the tag, by what it shows. `max` and `speed` stand for the IDs of the version. */
const modern = (max: string, speed: string): Record<string, string> => ({
  none: "",
  raised: `attributes:[{id:"${max}",base:40d}]`,
  lowered: `attributes:[{id:"${max}",base:4d}]`,
  healed: `attributes:[{id:"${max}",base:40d}],Health:33f`,
  "too healthy": `Health:33f`,
  "short id, int base": `attributes:[{id:"${max.replace("minecraft:", "")}",base:40}]`,
  "no base": `attributes:[{id:"${max}"}]`,
  "no base, modifier": `attributes:[{id:"${max}",modifiers:[{id:"a:b",amount:5d,operation:"add_value"}]}]`,
  "three modifiers": `attributes:[{id:"${max}",base:10d,modifiers:[{id:"a:b",amount:2d,operation:"add_value"},{id:"c",amount:0.5d,operation:"add_multiplied_base"},{id:"a:d",amount:1d,operation:"add_multiplied_total"}]}]`,
  "same modifier twice": `attributes:[{id:"${max}",base:10d,modifiers:[{id:"a:b",amount:2d,operation:"add_value"},{id:"a:b",amount:5d,operation:"add_value"}]}]`,
  "same attribute twice": `attributes:[{id:"${max}",base:20d},{id:"${max}",base:30d}]`,
  "same twice, modifiers": `attributes:[{id:"${max}",base:20d,modifiers:[{id:"a:b",amount:2d,operation:"add_value"}]},{id:"${max}",base:30d}]`,
  "unknown first": `attributes:[{id:"minecraft:nothing",base:3d},{id:"${max}",base:40d}]`,
  "unknown last": `attributes:[{id:"${max}",base:40d},{id:"minecraft:nothing",base:3d}]`,
  "not of the type": `attributes:[{id:"${max.includes("generic") ? "minecraft:generic.attack_speed" : "minecraft:luck"}",base:3d},{id:"${max}",base:40d}]`,
  "text base": `attributes:[{id:"${max}",base:"40"},{id:"${speed}",base:0.5d}]`,
  "bad operation": `attributes:[{id:"${max}",base:40d,modifiers:[{id:"a:b",amount:2d,operation:"add"}]}]`,
  "no amount": `attributes:[{id:"${max}",base:40d,modifiers:[{id:"a:b",operation:"add_value"}]}]`,
  "out of range": `attributes:[{id:"${max}",base:-5d}]`,
  "a compound": `attributes:{id:"${max}",base:40d}`,
  "prefixed id": `attributes:[{id:"minecraft:generic.max_health",base:40d}]`,
  "old form": `Attributes:[{Name:"generic.max_health",Base:40d,Modifiers:[{UUID:${UUID},Name:"x",Amount:2d,Operation:0}]}]`,
});
const old: Record<string, string> = {
  none: "", raised: "Attributes:[{Name:\"generic.max_health\",Base:40d}]", "full id": "Attributes:[{Name:\"minecraft:generic.max_health\",Base:40d}]",
  "no prefix": "Attributes:[{Name:\"max_health\",Base:40d}]", "before 1.16": "Attributes:[{Name:\"generic.maxHealth\",Base:40d}]",
  healed: "Attributes:[{Name:\"generic.max_health\",Base:40d}],Health:33f", "no base": "Attributes:[{Name:\"generic.max_health\"}]", "text base": "Attributes:[{Name:\"generic.max_health\",Base:\"40\"}]",
  ...Object.fromEntries([0, 1, 2, 3, -1].map(operation => [`operation ${operation}`, `Attributes:[{Name:"generic.max_health",Base:10d,Modifiers:[{UUID:${UUID},Name:"x",Amount:2d,Operation:${operation}}]}]`])),
  "no uuid": `Attributes:[{Name:"generic.max_health",Base:10d,Modifiers:[{Name:"x",Amount:2d,Operation:0}]}]`,
  "no name": `Attributes:[{Name:"generic.max_health",Base:10d,Modifiers:[{UUID:${UUID},Amount:2d,Operation:0}]}]`,
  "no operation": `Attributes:[{Name:"generic.max_health",Base:10d,Modifiers:[{UUID:${UUID},Name:"x",Amount:2d}]}]`,
  "same twice": "Attributes:[{Name:\"generic.max_health\",Base:20d},{Name:\"generic.max_health\",Base:30d}]",
  "new form": "attributes:[{id:\"minecraft:generic.max_health\",base:40d}]",
};
/** Java saves the attributes of one entity in an order that changes from run to run, so they are compared sorted. */
const sorted = (list: string): string => {
  if (!/^\[\{.*\}\]$/.test(list)) return list;
  const entries: string[] = [];
  let depth = 0, start = 1;
  for (let i = 1; i < list.length; i++) {
    if ("[{".includes(list[i]!)) { if (depth++ === 0) start = i; }
    else if ("]}".includes(list[i]!) && --depth === 0) entries.push(list.slice(start, i + 1));
  }
  return `[${entries.sort().join(", ")}]`;
};
/** The inputs, for packages/core/src/features/attribute/nbt.test.ts. */
const casesFile = new URL("./cases.json", import.meta.url);
const versions = ["1.20.4", "1.20.6", "1.21.1", "1.21.4", "1.21.5", "26.3"] as const;
const casesOf = (version: string): Record<string, string> => {
  const max = version.startsWith("1.21.1") ? "minecraft:generic.max_health" : "minecraft:max_health";
  return version.startsWith("1.20") ? old : modern(max, max.replace("max_health", "movement_speed"));
};
it("keeps the inputs next to the results", () => {
  const cases = Object.fromEntries(versions.map(version => [version, casesOf(version)]));
  if (process.env.JE2BE_ATTRIBUTE_RESULTS) writeFileSync(casesFile, `${JSON.stringify(cases, null, 1)}\n`);
  expect(JSON.parse(readFileSync(casesFile, "utf8"))).toEqual(cases);
});

it.each(versions)("records how %s reads the attributes of a summon", async version => {
  const source = javaGrammarSources().find(entry => entry.version === version);
  const java = await JavaServer.start(version === "26.3" ? {} : { runtime: await setupJavaGrammar(source!) });
  const results: Record<string, unknown> = {};
  const generic = ["1.20.4", "1.20.6", "1.21.1"].includes(version), max = generic ? "minecraft:generic.max_health" : "minecraft:max_health";
  try {
    const value = async (command: string) => (await java.exec(command)).trim().replace(/^.*?(?:has the following entity data|is|was): ?/, "").replace(/^.* is (-?[\d.]+)$/, "$1");
    await java.exec("tick freeze");
    const cases = casesOf(version);
    const names = Object.keys(cases);
    const look = async (tag: string) => ({
      health: await value(`data get entity @e[tag=${tag},limit=1] Health`), base: await value(`attribute @e[tag=${tag},limit=1] ${max} base get`),
      max: await value(`attribute @e[tag=${tag},limit=1] ${max} get`), saved: sorted(await value(`data get entity @e[tag=${tag},limit=1] ${version.startsWith("1.20") ? "Attributes" : "attributes"}`)),
    });
    for (const [i, name] of names.entries()) {
      const nbt = `{Tags:["c${i}"],NoAI:1b,PersistenceRequired:1b${cases[name] && `,${cases[name]}`}}`;
      const said = (await java.exec(`summon cow ${2 + i % 6 * 2}.5 -60 ${2 + Math.floor(i / 6) * 2}.5 ${nbt}`)).trim();
      results[name] = /^Summoned/.test(said) ? await look(`c${i}`) : said;
    }
    await java.exec("tick step 5");
    await new Promise(resolve => setTimeout(resolve, 1000));
    const after: Record<string, string> = {};
    for (const [i, name] of names.entries()) if (typeof results[name] === "object") after[name] = await value(`data get entity @e[tag=c${i},limit=1] Health`);
    results["health after 5 ticks"] = after;
  } finally { await java.stop(); }
  const all = (() => { try { return JSON.parse(readFileSync(resultsFile, "utf8")) as Record<string, unknown>; } catch { return {}; } })();
  if (process.env.JE2BE_ATTRIBUTE_RESULTS) writeFileSync(resultsFile, `${JSON.stringify({ ...all, [version]: results }, null, 1)}\n`);
  else expect(results).toEqual(all[version]);
}, 300_000);
