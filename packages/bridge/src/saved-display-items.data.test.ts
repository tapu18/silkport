import { describe, expect, it } from "vitest";
import { collectPlacedEntities, type JavaWorld } from "@je2be/converter";
import { child, deserializeStorage, nbt, parseSnbt, type NbtTag } from "@je2be/core";
import { SAVED_ITEMS } from "./saved-display-items/cases.ts";
import { COMPONENT_CASES, type ComponentVersion } from "./saved-display-items/component-cases.ts";
import { KEPT, KEPT_COMPONENTS, readComponentRecord, readRecord, typed, typedSnbt } from "./saved-display-items/record.ts";

// The items of java.json, which saved-display-items.servers.test.ts records and compares with BDS (#824).
const record = readRecord();

function convert(saved: string | null, dataVersion: number) {
  const entity = nbt.compound({
    id: nbt.string("minecraft:item_display"), Pos: nbt.list("double", [8, -50, 8].map(value => ({ type: "double", value }))),
    ...(saved !== null && { item: parseSnbt(saved) }),
  });
  const world = { dimensions: () => ["minecraft:overworld"], entities: () => [entity] } as unknown as JavaWorld;
  const { entities, report } = collectPlacedEntities(world, false, dataVersion, []);
  expect(entities).toHaveLength(1);
  return { item: child(deserializeStorage(entities[0]!.displayNbt!), "item"), reasons: report.fields.filter(({ field }) => field === "item").map(({ reason }) => reason) };
}

it("has a record of every case", () => expect(Object.keys(record)).toEqual(Object.keys(SAVED_ITEMS)));

it.each(Object.entries(record))("converts the saved item of a display as Java 26.3 does: %s", (name, { saved, upgraded }) => {
  const { item, reasons } = convert(saved, 3700), kept = child(item, "tag");
  if (KEPT[name]) {
    expect(kept?.type === "compound" && [...kept.value.keys()].sort()).toEqual([...KEPT[name]].sort());
    expect(reasons).toEqual([expect.stringContaining("components へ変換できず")]);
    for (const key of KEPT[name]) expect(reasons[0]).toContain(key);
  } else {
    expect(item ? typed(item) : null).toEqual(typedSnbt(upgraded));
    expect(reasons).toEqual([]);
  }
});

describe.each([["1.20.5", 3837], ["1.21.4", 4189]] as [ComponentVersion, number][])("components that Java %s saved (#1993)", (version, dataVersion) => {
  const record = readComponentRecord(version);

  it("has a record of every case", () => expect(Object.keys(record)).toEqual(Object.keys(COMPONENT_CASES[version])));

  it.each(Object.entries(record))("converts the saved item of a display as Java 26.3 does: %s", (name, { saved, upgraded }) => {
    const { item, reasons } = convert(saved, dataVersion), kept = KEPT_COMPONENTS[name];
    if (kept) {
      expect(reasons).toEqual([expect.stringContaining("Java 26.3 の形へ変換できず")]);
      for (const component of kept) {
        expect(reasons[0]).toContain(component);
        expect(typed(child(child(item, "components"), component)!)).toEqual(typed(child(child(parseSnbt(saved!), "components"), component)!));
      }
      const others = (tag: NbtTag) => Object.entries(typed(child(tag, "components")!) as object).filter(([component]) => !kept.includes(component));
      expect(others(item!)).toEqual(others(parseSnbt(upgraded!)));
    } else {
      expect(item ? typed(item) : null).toEqual(typedSnbt(upgraded));
      expect(reasons).toEqual([]);
    }
  });
});

it("keeps the components of Java 1.21.5 and later", () => {
  const saved = '{id:"minecraft:stick",count:1,components:{"minecraft:custom_name":"Key","minecraft:enchantments":{"minecraft:sharpness":1}}}';
  const { item, reasons } = convert(saved, 4325);
  expect(typed(item!)).toEqual(typedSnbt(saved));
  expect(reasons).toEqual([]);
});
