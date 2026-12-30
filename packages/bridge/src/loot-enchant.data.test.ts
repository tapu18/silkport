import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { drawEnchantments, readLootTable } from "@je2be/core";
import { casesOf, lootTables, ROLLS, SEED, versions } from "./loot-enchant/cases.ts";
import { javaDice } from "./loot-enchant/java-random.ts";

// Draw with the random numbers Java had in loot-enchant.servers.test.ts, and compare every item (#1040).
const java = JSON.parse(readFileSync(new URL("./loot-enchant/java.json", import.meta.url), "utf8")) as Record<string, Record<string, string>>;
/** The order of the enchantments on an item is that of Java's maps. */
const sorted = (shown: string) => shown.split(", ").filter(Boolean).sort();

describe.each(versions)("random enchantments of loot functions on Java %s (#1040)", version => {
  const tables = lootTables(version);
  // Items with enchantments from before are in loot.test.ts.
  it.each(casesOf(version).filter(([, { before }]) => !before?.some(({ function: name }) => name === "set_enchantments")))("%s", (id, { item }) => {
    const { table, problems } = readLootTable(tables[`probe:${id}`], undefined, version);
    expect(problems).toEqual([]);
    const entry = table!.pools[0]!.entries[0]!, fn = "functions" in entry ? entry.functions!.at(-1)! : undefined;
    if (fn?.kind !== "enchantRandomly" && fn?.kind !== "enchantWithLevels") throw new Error("expected a random enchantment");
    const dice = javaDice(SEED);
    const drawn = Array.from({ length: ROLLS }, () => {
      const levels = drawEnchantments(fn, "minecraft:" + item, dice, n => typeof n === "number" ? n : "min" in n ? n.min + dice.int(n.max - n.min + 1) : NaN);
      return [...(levels && item === "book" ? ["1x enchanted_book"] : []), ...(levels ?? []).map(([name, level]) => `${name === "sweeping_edge" && version === "1.20.4" ? "sweeping" : name} ${level}`)].sort();
    });
    expect(drawn).toEqual(java[version]![id]!.split("; ").map(sorted));
  });
});
