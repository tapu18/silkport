import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultExecutionContext, MappingLookup, predicateProblems, readAdvancementDefinition, readLootTable, readPredicate, RuntimeState, type ExecutionHost, type MappingTables } from "@je2be/core";
import { javaGrammarSources } from "@je2be/converter";
import { advancements, booleans, lootTables, predicates, values } from "./loose-json/cases.ts";
import { casesFor, values as laterValues } from "./loose-json/later.ts";
import { paths } from "./paths.ts";

// Compare the readers with versioned-grammar-loose-json.servers.test.ts's record of Java (#1682).
type Progress = { start: boolean; a: boolean; both: boolean; revoked: boolean };
type Outcomes = { predicates: Record<string, boolean | "not loaded">; lootTables: Record<string, unknown>; advancements: Record<string, Progress | "not loaded"> };
const java = JSON.parse(readFileSync(new URL("./loose-json/java.json", import.meta.url), "utf8")) as Record<string, Outcomes>;
const mappings = new MappingLookup(JSON.parse(readFileSync(paths.mappings, "utf8")) as MappingTables);

/** The blocks around the test entity, in Bedrock's form. */
const world = new Map([
  ["8,-61,8", mappings.blockPredicateTargets("minecraft:farmland", { moisture: "7" })],
  ["9,-60,8", mappings.blockPredicateTargets("minecraft:oak_fence_gate", { facing: "north", in_wall: "false", open: "false" })],
].map(([at, mapped]) => {
  if (typeof mapped === "string" || mapped!.status !== "mapped") throw new Error(`no block at ${String(at)}`);
  return [at as string, mapped!.targets[0]!];
}));
const zombie = { id: "z", type: "minecraft:zombie", tags: ["probe"], position: [8.5, -60, 8.5] as [number, number, number], rotation: [0, 0] as [number, number], dimension: "minecraft:overworld", eyeHeight: 1.7 };
const host = {
  entities: () => [zombie], readBlock: () => undefined, isBlockLoaded: () => true, entityPredicateFlag: () => false,
  worldTime: () => ({ day: 0, timeOfDay: 0 }), relatedEntities: () => [],
  matchBlock: (_dimension: string, at: number[], block: { id: string; states: Record<string, unknown> }) => {
    const actual = world.get(at.join());
    return actual?.id === block.id && Object.entries(block.states).every(([key, value]) => actual.states[key] === value);
  },
} as unknown as ExecutionHost;

/** The outcome at the runtime, or `reported` when the converter names the part it cannot read. */
function evaluate(raw: unknown, version: string): boolean | string {
  const predicate = readPredicate(raw, mappings, version);
  if (predicateProblems(predicate).length) return "reported";
  const state = new RuntimeState();
  state.host = host;
  state.scores.addObjective("probe");
  state.scores.set("z", "probe", 3);
  state.predicates.definitions.set("probe:p", JSON.parse(JSON.stringify(predicate)));
  return state.predicates.evaluate("probe:p", { ...defaultExecutionContext(), executor: "z", position: zombie.position }, host);
}

/** The converter reports the files that Java does not load. */
const outcomes = (recorded: Outcomes["predicates"]) => Object.fromEntries(Object.entries(recorded).map(([id, value]) => [id, value === "not loaded" ? "reported" : value]));

describe.each(Object.keys(java))("JSON values of another type on Java %s (#1682)", version => {
  const recorded = java[version]!;

  it("evaluates predicates as Java does, or reports them", () => {
    expect(Object.fromEntries(Object.entries(predicates).map(([id, raw]) => [id, evaluate(raw, version)]))).toEqual(outcomes(recorded.predicates));
  });

  it("reads the boolean fields of loot functions as Java does", () => {
    const read = (id: string) => readLootTable(lootTables[id], undefined, version);
    for (const name of Object.keys(booleans)) for (const key of Object.keys(values)) {
      const same = ["true", "false"].find(value => JSON.stringify(recorded.lootTables[`${name}_${value}`]) === JSON.stringify(recorded.lootTables[`${name}_${key}`]));
      expect(read(`${name}_${key}`), `${name}_${key}`).toEqual(read(`${name}_${same}`));
      expect(read(`${name}_${key}`).problems).toEqual([]);
    }
  });

  it("completes advancements when Java does", () => {
    const observed = Object.fromEntries(Object.entries(advancements).map(([id, raw]) => {
      const definition = readAdvancementDefinition(raw, mappings, version);
      if (!definition) return [id, "not loaded"];
      const { advancements: state } = new RuntimeState();
      state.setDefinitions(new Map([["probe:a", definition]]));
      const done = () => state.matches("p", { "probe:a": true }), after = (grant: boolean, name: string) => { state.change("p", "probe:a", grant, name); return done(); };
      return [id, { start: done(), a: after(true, "a"), both: after(true, "b"), revoked: after(false, "a") }];
    }));
    expect(observed).toEqual(recorded.advancements);
  });
});

// The record of versioned-grammar-loose-json-later.servers.test.ts, where a value is told by the boolean that gives the same item.
const later = JSON.parse(readFileSync(new URL("./loose-json/java-later.json", import.meta.url), "utf8")) as Record<string, Omit<Outcomes, "advancements">>;

it("has a record of every version from 1.20.4", () => {
  expect(Object.keys(later)).toEqual(javaGrammarSources().filter(({ dataVersion }) => dataVersion >= 3700).map(({ version }) => version));
});

describe.each(Object.keys(later))("JSON values of another type on Java %s (#1709)", version => {
  const recorded = later[version]!, cases = casesFor(version);

  it("evaluates predicates as Java does, or reports them", () => {
    expect(Object.fromEntries(Object.entries(cases.predicates).map(([id, raw]) => [id, evaluate(raw, version)]))).toEqual(outcomes(recorded.predicates));
  });

  it("reads the boolean fields of loot functions as Java does", () => {
    const read = (id: string) => readLootTable(cases.lootTables[id], undefined, version);
    for (const name of Object.keys(booleans)) {
      // From 1.20.5 set_lore needs a mode, and `replace` alone is no longer a file that Java loads.
      if (recorded.lootTables[`${name}_true`] === "not loaded") { expect(name).toBe("lore"); expect(read(`${name}_true`).table).toBeUndefined(); continue; }
      expect(read(`${name}_true`)).not.toEqual(read(`${name}_false`));
      for (const key of Object.keys(laterValues)) {
        const id = `${name}_${key}`, same = recorded.lootTables[id];
        if (same === "not loaded") { expect(read(id).table, id).toBeUndefined(); expect(read(id).problems, id).toHaveLength(1); continue; }
        expect(read(id).problems, id).toEqual([]);
        if (key === "true" || key === "false") continue;
        expect(read(id), id).toEqual(read(`${name}_${same as string}`));
      }
    }
  });
});

it("reports a range that narrows the age of a vine, whose tip is told from its stem only when the block is read (#1569)", () => {
  const read = (age: unknown) => readPredicate({ condition: "minecraft:location_check", predicate: { block: { blocks: ["minecraft:kelp"], state: { age } } } }, mappings, "1.20.1");
  expect(predicateProblems(read({ min: 3 }))).toHaveLength(1);
  expect(predicateProblems(read({ min: 0, max: 25 }))).toEqual([]);
  expect(predicateProblems(read(3))).toEqual([]);
});
