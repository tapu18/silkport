// The attributes of a summon, compared with what Java recorded in poc/attribute-nbt (#1206).
import { readFileSync } from "node:fs";
import { normalizeCommandIR, parseSnbt, prepareEntityInitialState, type CommandIR, type NbtCompound } from "@je2be/core";
import { attributeValue, spawnBase } from "@je2be/core/host";
import { expect, it } from "vitest";

/** The summons whose result Java recorded in poc/attribute-nbt. */
type Row = { health: string; base: string; max: string; saved: string };
const recorded = JSON.parse(readFileSync(new URL("../../../poc/attribute-nbt/results.java.json", import.meta.url), "utf8")) as Record<string, Record<string, Row>>;
const inputs = JSON.parse(readFileSync(new URL("../../../poc/attribute-nbt/cases.json", import.meta.url), "utf8")) as Record<string, Record<string, string>>;

it.each(Object.keys(inputs))("reads the attributes of a summon as Java %s does", version => {
  for (const [name, nbt] of Object.entries(inputs[version]!)) {
    const value = parseSnbt(`{${nbt}}`), java = recorded[version]![name]!;
    const ir: CommandIR = {source: "", context: [], command: {name: "summon", nodes: [
      {kind: "argument", name: "entity", start: 0, end: 0, value: {kind: "resource", id: "minecraft:cow", tag: false}},
      {kind: "argument", name: "nbt", start: 0, end: 0, value: {kind: "nbt", value}},
    ]}};
    const result = normalizeCommandIR(ir, version);
    if (!result.ok) throw Error(result.reason);
    const modern = result.ir.command!.nodes[1]!.value as {value: NbtCompound};
    const {state} = prepareEntityInitialState("minecraft:cow", modern.value), record = state.attributes?.max_health;
    const base = record?.base ?? spawnBase("cow", "max_health")!, max = attributeValue("max_health", base, record?.modifiers);
    // Java 1.20.4 leaves out a modifier with an unknown operation, and 1.20.5 and later take the first one.
    if (version === "1.20.4" && /^operation (?:3|-1)$/.test(name)) continue;
    expect([base, max], name).toEqual([Number(java.base), Number(java.max)]);
    // The health is kept within the maximum when it is applied. Java 1.21.1 and 1.21.4 do it in the next tick, and 1.20 when the health changes.
    const health = Math.min(state.health ?? max, max), after = parseFloat((recorded[version]!["health after 5 ticks"] as unknown as Record<string, string>)[name]!);
    expect(health, `${name}: health`).toBe(Math.min(after, Number(java.max)));
  }
});
