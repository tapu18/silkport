import { joinLore, nbt, savedLoreLine } from "@je2be/core";
import { expect, it } from "vitest";
import { bedrockLore } from "./item-texts.ts";

const data = nbt.compound({ a: nbt.int(1) });

it("leaves out the item data the runtime keeps in the lore", () => {
  expect(bedrockLore(joinLore([], data).map(savedLoreLine))).toEqual([]);
  expect(bedrockLore(joinLore(["§6first", "last"], data).map(savedLoreLine))).toEqual([[["first", "gold"]], [["last", ""]]]);
  expect(bedrockLore(["plain"])).toEqual([[["plain", ""]]]);
});
