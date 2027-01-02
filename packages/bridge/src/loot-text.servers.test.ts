import { fixedJavaVersion } from "@je2be/converter";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { datapack, setup } from "./loot-text/cases.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { javaItemTexts } from "./scenario/item-texts.ts";
import { scenarioJavaVersion } from "./scenario/java-version.ts";

const golden = new URL("./loot-text/java.json", import.meta.url);

for (const version of ["1.20.4", "1.20.5", "26.3", fixedJavaVersion]) it(`records the names and lore of loot functions on Java ${version} (#1846)`, async () => {
  const pack = datapack(version), runtime = await scenarioJavaVersion({ version });
  const java = await startScenarioJava(pack, runtime), json = version !== "26.3" && version !== fixedJavaVersion;
  try {
    await java.exec("tick freeze");
    for (const command of [...setup, `data modify storage probe:s json set value ${json ? `'{"text":"J","color":"red"}'` : `{text:"J",color:"red"}`}`]) {
      const written = command.replace(/NAME\((\w+)\)/, (_, name: string) => json ? `'"${name}"'` : `"${name}"`);
      expect(await java.exec(written), written).not.toMatch(/<--\[HERE\]|Incorrect|Unknown|Expected/);
    }
    await loadScenarioDatapack(java, pack, [], runtime);
    await java.exec("function probe:run");
    const stored = ((await java.dump({ storage: true })).storage!["probe:out"]) as Record<string, object>;
    const observed = Object.fromEntries(Object.entries(stored).map(([id, item]) => [id, javaItemTexts(item, json)]));
    expect(Object.keys(observed).sort()).toEqual([...Object.keys(pack.lootTables!).map(id => id.slice(6)), "before_change", "after_change"].sort());
    const all = JSON.parse(readFileSync(golden, "utf8")) as Record<string, unknown>;
    // UUIDs of the entities differ in each world.
    const stable = JSON.parse(JSON.stringify(observed, (key, value: unknown) => ["insertion", "hoverEvent", "hover_event"].includes(key) ? undefined : value)) as Record<string, unknown>;
    if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, `${JSON.stringify({ ...all, [version]: stable }, null, 1)}\n`);
    else expect(stable).toEqual(all[version]);
  } finally { await java.stop(); }
}, 280_000);
