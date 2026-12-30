import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { casesOf, datapack, ROLLS, versions } from "./loot-enchant/cases.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { scenarioJavaVersion } from "./scenario/java-version.ts";

const golden = new URL("./loot-enchant/java.json", import.meta.url);
type Stack = { id: string; Slot: number; [field: string]: unknown };

const short = (id: string) => id.replace(/^minecraft:/, "");
/** `<count>x <item>`, unless it is one of the item in the table, and the enchantments by name: from 1.20.6 on, their order changes with each start of the server. */
function shown(stack: Stack, item: string): string {
  const { components = {}, tag = {} } = stack as { components?: Record<string, unknown>; tag?: Record<string, unknown> };
  const count = Number(stack.count ?? stack.Count), id = short(stack.id);
  const old = (tag.StoredEnchantments ?? tag.Enchantments) as { id: string; lvl: number }[] | undefined;
  const component = (components["minecraft:stored_enchantments"] ?? components["minecraft:enchantments"] ?? {}) as Record<string, unknown>;
  const levels = old ? old.map(({ id, lvl }) => [id, lvl] as const) : Object.entries((component.levels ?? component) as Record<string, number>);
  return [...(count === 1 && id === item ? [] : [`${count}x ${id}`]), ...(components["minecraft:lore"] || (tag.display as object | undefined) ? ["lore"] : []),
    ...levels.map(([id, level]) => `${short(id)} ${level}`).sort()].join(", ");
}

for (const version of versions) it(`records the random enchantments of loot functions on Java ${version} (#1040)`, async () => {
  const pack = datapack(version), runtime = await scenarioJavaVersion({ version });
  const java = await startScenarioJava(pack, runtime);
  try {
    await loadScenarioDatapack(java, pack, [], runtime);
    await java.exec("gamerule maxCommandChainLength 100000");
    await java.exec("function probe:run");
    const stored = (await java.dump({ storage: true })).storage!["probe:out"] as Record<string, Stack[]>;
    const observed = Object.fromEntries(casesOf(version).map(([id, { item }]) => {
      expect(stored[id]!.map(({ Slot }) => Slot), id).toEqual(Array.from({ length: ROLLS }, (_, slot) => slot));
      return [id, stored[id]!.map(stack => shown(stack, item)).join("; ")];
    }));
    const all = JSON.parse(readFileSync(golden, "utf8")) as Record<string, unknown>;
    if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, JSON.stringify({ ...all, [version]: observed }, null, 1) + "\n");
    else expect(observed).toEqual(all[version]);
  } finally { await java.stop(); }
}, 280_000);
