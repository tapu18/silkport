import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { usedItemTable, usedLoss, type MappingTables } from "@je2be/core";
import { countsInAir, countsOnBlock, countsWhenEaten, countsWhenHitting, countsWhenMining } from "@je2be/core/host";
import { paths } from "./paths.ts";

// #2054: the rules of the runtime against what Java counted and Bedrock reported for the same actions.
const golden = (name: string) => JSON.parse(readFileSync(new URL(`../../../poc/used-items/${name}.json`, import.meta.url), "utf8"));
const java = golden("java") as Record<string, string>, bedrock = golden("bedrock") as Record<string, Record<string, string>>;
const short = (id: string) => id.replace("minecraft:", "");
const {items} = JSON.parse(readFileSync(paths.mappings, "utf8")) as MappingTables;
const known = Object.keys(JSON.parse(readFileSync(join(dirname(paths.commandsReport), "registries.json"), "utf8"))["minecraft:item"].entries).map(short);
const supported = known.filter(id => !usedLoss(id));
const counted = (trial: string) => java[trial]!.split(" ").filter(id => supported.includes(id)).sort();
const javaOf = new Map(items.map(row => [short(row.bedrockId), short(row.javaId)] as const).filter(([, id]) => !["debug_stick", "knowledge_book"].includes(id)));

it("counts the items that Java counts for each action", () => {
  expect(supported.filter(countsInAir).sort()).toEqual(counted("air"));
  expect(supported.filter(countsWhenEaten).sort()).toEqual(counted("eat"));
  for (const trial of ["dig_stone", "dig_torch"]) expect(supported.filter(countsWhenMining).sort(), trial).toEqual(counted(trial));
  expect(supported.filter(countsWhenHitting).sort()).toEqual(counted("attack"));
});

it("counts the clicks on blocks that Java counts, by the events of Bedrock", () => {
  const blocks: Record<string, string> = {jukebox: "jukebox", lectern: "lectern", anchor: "respawn_anchor", pot: "flower_pot", douse: "campfire", light: "campfire", cook: "campfire", cauldron: "cauldron", cauldron_fill: "cauldron",
    shelf: "oak_shelf", chest: "chest", crafting_table: "crafting_table", door: "wooden_door", lever: "lever", bookshelf: "chiseled_bookshelf", decorated_pot: "decorated_pot", sign: "standing_sign", cake: "cake"};
  const wrong: string[] = [];
  for (const [trial, rows] of Object.entries(bedrock)) for (const [events, ids] of Object.entries(rows)) {
    if (!events.includes("interactBlock")) continue;
    for (const id of ids.split(" ")) {
      const item = javaOf.get(id)!;
      if (usedLoss(item)) continue;
      const counts = countsOnBlock({item, block: `minecraft:${blocks[trial] ?? "stone"}`, placed: events.includes("placeBlock"), changed: !events.includes("sameItem"), sneaking: false});
      if (counts !== java[trial]!.split(" ").includes(item)) wrong.push(`${trial} ${item}`);
    }
  }
  // Java clicks the bare block with these, and the client then uses them in the air: see `pour` and `boats_ground`.
  const passed = /^on_(?:stone|grass) (?:\w+_(?:boat|raft)|(?!powder_snow)\w+_bucket)$/;
  // Java needs an operator for a jigsaw block, and a dye a sign with a text.
  expect(wrong.filter(one => !passed.test(one)).sort()).toEqual(["on_grass jigsaw", "on_stone jigsaw", "sign glow_ink_sac", "sign red_dye"]);
  expect(counted("pour").length).toBeGreaterThan(8);
});

it("counts lily pads and frogspawn from Java 26.4 only (#994)", () => {
  const counts = (uncountedWaterPlants?: boolean) => ["lily_pad", "frogspawn", "stone"].map(item => countsOnBlock({item, block: "minecraft:water", placed: true, changed: true, sneaking: false, uncountedWaterPlants}));
  expect(counts()).toEqual([true, true, true]);
  expect(counts(true)).toEqual([false, false, true]);
});

it("does not support the items that Bedrock keeps as one", () => {
  const same = new Map<string, string[]>();
  for (const {javaId, bedrockId} of items) same.set(bedrockId, [...same.get(bedrockId) ?? [], short(javaId)]);
  expect(known.filter(id => usedLoss(id) === "shared").sort()).toEqual([...same.values()].filter(ids => ids.length > 1).flat().filter(id => id !== "stick" && id !== "book").sort());
  expect(known.filter(id => usedLoss(id) === "renamed")).toEqual([]);
});

it("names Bedrock items that look like another Java item", () => {
  expect(usedItemTable(items, new Set(["snow", "stone"])).toSorted()).toEqual([["snow", "snow_block"], ["snow_layer", "snow"]]);
  expect(usedItemTable(items, new Set(["stone"]))).toEqual([]);
  expect(usedItemTable(items, "all").length).toBeGreaterThan(40);
});
