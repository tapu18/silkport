import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";
import { PLAIN_FOOD } from "@je2be/core";
import { paths } from "./paths.ts";
import { COMPONENT_CASES, stackSnbt, type ComponentVersion } from "./saved-display-items/component-cases.ts";
import { compareSavedItems } from "./saved-display-items/compare.ts";
import { componentRecordFile, KEPT_COMPONENTS, readComponentRecord } from "./saved-display-items/record.ts";

it("knows the food that Java gives a plain consumable", () => {
  const items = join(dirname(paths.commandsReport), "minecraft", "components", "item");
  const usual = JSON.stringify({ sound: "minecraft:entity.generic.eat" }), plain = readdirSync(items).filter(file => {
    const { components } = JSON.parse(readFileSync(join(items, file), "utf8")) as { components: Record<string, object> };
    return JSON.stringify(components["minecraft:consumable"]) === usual;
  });
  expect(plain.map(file => "minecraft:" + basename(file, ".json")).sort()).toEqual([...PLAIN_FOOD].sort());
});

it.each<ComponentVersion>(["1.20.5", "1.21.4"])("reads the components that Java %s saved in item displays as the pinned Java does (#1993)", version => compareSavedItems({
  version, items: Object.fromEntries(Object.entries(COMPONENT_CASES[version]).map(([name, one]) => [name, stackSnbt(one)])), kept: KEPT_COMPONENTS,
  readGolden: () => readComponentRecord(version),
  writeGolden: record => writeFileSync(componentRecordFile(version), JSON.stringify(record, null, 1) + "\n"),
}), 300_000);
