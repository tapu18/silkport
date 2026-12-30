import { expect, it } from "vitest";
import { collectPlacedEntities, type JavaWorld } from "@je2be/converter";
import { child, deserializeStorage, nbt, parseSnbt } from "@je2be/core";
import { SAVED_ITEMS } from "./saved-display-items/cases.ts";
import { KEPT, readRecord, typed, typedSnbt } from "./saved-display-items/record.ts";

// The items of java.json, which saved-display-items.servers.test.ts records and compares with BDS (#824).
const record = readRecord();

it("has a record of every case", () => expect(Object.keys(record)).toEqual(Object.keys(SAVED_ITEMS)));

it.each(Object.entries(record))("converts the saved item of a display as Java 26.3 does: %s", (name, { saved, upgraded }) => {
  const entity = nbt.compound({
    id: nbt.string("minecraft:item_display"), Pos: nbt.list("double", [8, -50, 8].map(value => ({ type: "double", value }))),
    ...(saved !== null && { item: parseSnbt(saved) }),
  });
  const world = { dimensions: () => ["minecraft:overworld"], entities: () => [entity] } as unknown as JavaWorld;
  const { entities, report } = collectPlacedEntities(world, false, 3700, []);
  expect(entities).toHaveLength(1);
  const item = child(deserializeStorage(entities[0]!.displayNbt!), "item"), kept = child(item, "tag");
  const reasons = report.fields.filter(({ field }) => field === "item").map(({ reason }) => reason);
  if (KEPT[name]) {
    expect(kept?.type === "compound" && [...kept.value.keys()].sort()).toEqual([...KEPT[name]].sort());
    expect(reasons).toEqual([expect.stringContaining("components へ変換できず")]);
    for (const key of KEPT[name]) expect(reasons[0]).toContain(key);
  } else {
    expect(item ? typed(item) : null).toEqual(typedSnbt(upgraded));
    expect(reasons).toEqual([]);
  }
});
