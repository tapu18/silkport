import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultExecutionContext, isEarlierJavaRelease, nbt, readLootTable, rollLoot, RuntimeState, type ExecutionHost } from "@je2be/core";
import { cases, datapack } from "./loot-text/cases.ts";
import { bedrockRuns, javaRuns, type ShownRun } from "./scenario/runtime-host/text-nbt.ts";

// Compare what the runtime gives with loot-text.servers.test.ts's record of Java (#1846).
type Position = [number, number, number];
type Given = { name?: unknown; itemName?: unknown; lore?: unknown[] };
const java = JSON.parse(readFileSync(new URL("./loot-text/java.json", import.meta.url), "utf8")) as Record<string, Record<string, Given>>;

const stand = (id: string, x: number, z: number, ...tags: string[]) =>
  ({ id, type: "minecraft:armor_stand", tags, position: [x, -60, z] as Position, rotation: [0, 0] as [number, number], dimension: "minecraft:overworld", eyeHeight: 1.7775 });
const entities = [stand("Me", 20.5, 20.5, "self"), stand("BySelf", 22.5, 20.5, "by_self", "near"), stand("ByRun", 42.5, 40.5, "near")];
const barrels: Record<string, string> = { "21,-60,20": "minecraft:stone", "41,-60,40": "minecraft:dirt" };
const host = {
  entities: () => entities, readBlock: () => undefined, isBlockLoaded: () => true,
  readEntityField: (id: string, field: string) => field === "CustomName" ? { success: true, value: nbt.string(id) }
    : field === "Tags" ? { success: true, value: nbt.list("string", entities.find(entity => entity.id === id)!.tags.map(nbt.string)) } : undefined,
  readBlockNbt: (_dimension: string, at: Position) => {
    const id = barrels[at.join()];
    return id && nbt.compound({ Items: nbt.list("compound", [nbt.compound({ Slot: nbt.byte(0), id: nbt.string(id), count: nbt.int(1) })]) });
  },
} as unknown as ExecutionHost;

describe.each(Object.keys(java))("names and lore of loot functions on Java %s (#1846)", version => {
  const recorded = java[version]!, tables = datapack(version).lootTables!;
  const give = (id: string, code = [1, 2]) => {
    const { table, problems } = readLootTable(tables[`probe:${id}`], undefined, version);
    const state = new RuntimeState(host);
    state.scores.addObjective("n");
    for (const [holder, value] of [["#fake", 3], ["Me", 7]] as const) state.scores.set(holder, "n", value);
    const json = !isEarlierJavaRelease(version, "26.3") ? nbt.compound({ text: nbt.string("J"), color: nbt.string("red") }) : nbt.string('{"text":"J","color":"red"}');
    state.storage.values.set("probe:s", nbt.compound({ code: nbt.list("int", code.map(nbt.int)), word: nbt.string("ab c"), both: nbt.compound({ a: nbt.byte(1), b: nbt.string("x") }), json }));
    state.lootTables.set("probe:t", JSON.parse(JSON.stringify(table)));
    const context = { ...defaultExecutionContext(), position: [40.5, -60, 40.5] as Position, ...(cases[id]!.executor !== "server" && { executor: "Me" }) };
    const stacks = rollLoot(state, "probe:t", context);
    if (typeof stacks === "string") throw new Error(`${id}: ${stacks}`);
    const { name, lore } = stacks[0]!;
    return { problems, shown: { ...(name !== undefined && { name: runs(name) }), ...(lore !== undefined && { lore: lore.map(runs) }) } };
  };
  const runs = (text: string) => bedrockRuns([{ text }], {});
  /** The runs of a component, with the format "%s!" of the cases filled in, as the converter does (#1012). */
  const shownRuns = (text: unknown): ShownRun[] => javaRuns(text).flatMap(([shown, style]): ShownRun[] => typeof shown === "string" ? [[shown, style]] : [...shown.with[0]!, ["!", style]])
    .reduce<ShownRun[]>((all, [text, style]) => { const last = all.at(-1); if (last?.[1] === style) last[0] = `${last[0] as string}${text as string}`; else all.push([text, style]); return all; }, []);
  /** What Java shows. A name with a component that Java left unresolved is not given on Bedrock. */
  const expected = ({ name, itemName, lore }: Given) => {
    const all = [name ?? itemName ?? "", ...lore ?? []];
    if (all.some(text => /"(?:nbt|score|selector)":/.test(JSON.stringify(text)))) return {};
    return { ...((name ?? itemName) !== undefined && { name: shownRuns(name ?? itemName) }), ...(lore && { lore: lore.map(shownRuns) }) };
  };
  const ids = Object.keys(tables).map(id => id.slice("probe:".length));

  it("gives the texts that Java resolves, and leaves out the others", () => {
    const wanted = Object.fromEntries(ids.map(id => [id, expected(recorded[id]!)]));
    // Java keeps the score of two entities unresolved. Here the name before it stays.
    wanted.name_twice = { name: javaRuns("before") };
    expect(Object.fromEntries(ids.map(id => [id, give(id).shown]))).toEqual(wanted);
    expect(give("name_digits", [8, 9]).shown).toEqual(expected(recorded.after_change!));
  });

  it("reports the components that Java never resolves", () => {
    for (const id of ids) {
      expect(give(id).problems, id).toEqual(/_(?:no_entity|killer)_/.test(id) ? [expect.stringContaining("entity が this でないため")] : []);
    }
  });
});
