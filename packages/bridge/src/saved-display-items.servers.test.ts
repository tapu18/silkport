import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { SAVED_ITEMS } from "./saved-display-items/cases.ts";
import { compareSavedItems } from "./saved-display-items/compare.ts";
import { KEPT, readRecord, recordFile } from "./saved-display-items/record.ts";

it("reads the items that Java 1.20.4 saved in item displays as Java 26.3 does (#824)", () => compareSavedItems({
  version: "1.20.4", items: SAVED_ITEMS, kept: KEPT, readGolden: readRecord,
  writeGolden: record => writeFileSync(recordFile, JSON.stringify(record, null, 1) + "\n"),
}), 300_000);
