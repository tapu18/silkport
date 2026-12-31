import { describe, expect, it } from "vitest";
import { parseSnbt } from "../../command/snbt.ts";
import type { NbtCompound } from "../../nbt/nbt.ts";
import { prepareEntityInitialState } from "./initial-state.ts";
import { villagerClothes, villagerProfessions, villagerStructures } from "./villager.ts";

const prepare = (snbt: string, type = "minecraft:villager") => {
  const {state, issues} = prepareEntityInitialState(type, parseSnbt(snbt) as NbtCompound);
  return [state.villager, issues.map(({field, reason}) => `${field}: ${reason}`)];
};

describe("VillagerData (#1936)", () => {
  it("reads professions and clothes, with Java's defaults for what is missing", () => {
    for (const profession of villagerProfessions) expect(prepare(`{VillagerData:{profession:"minecraft:${profession}",type:"minecraft:taiga",level:1}}`)).toEqual([{profession, clothes: "taiga"}, []]);
    for (const clothes of villagerClothes) expect(prepare(`{VillagerData:{profession:"nitwit",type:"${clothes}"}}`)).toEqual([{profession: "nitwit", clothes}, []]);
    expect(prepare("{VillagerData:{}}")).toEqual([{profession: "none", clothes: "plains"}, []]);
    expect(prepare("{NoAI:1b}")).toEqual([undefined, []]);
  });
  it("names what it leaves out", () => {
    expect(prepare('{VillagerData:{profession:"a:b",type:"a:c",level:3}}')).toEqual([{profession: "none", clothes: "plains"},
      ["VillagerData.profession: 村人の職業に BE で対応するものがない: a:b", "VillagerData.type: 村人の服装に BE で対応するものがない: a:c", "VillagerData.level: 村人の取引レベルの復元は未対応"]]);
    // The age counts wherever it stands in the NBT.
    expect(prepare('{VillagerData:{profession:"farmer",type:"snow"},Age:-100}')).toEqual([{profession: "baby", clothes: "snow"}, ["VillagerData.profession: 村人の幼体の職業は再現しない: farmer"]]);
    expect(prepare("{Age:-100,VillagerData:{}}")).toEqual([{profession: "baby", clothes: "plains"}, []]);
    expect(prepare("{VillagerData:{}}", "minecraft:zombie_villager")).toEqual([undefined, [expect.stringContaining("minecraft:zombie_villager")]]);
    expect(prepare("{VillagerData:1}")).toEqual([undefined, [expect.stringContaining("読み取れない")]]);
  });
  it("makes only the structures that the world can use", () => {
    const look = {profession: "nitwit", clothes: "swamp"} as const;
    expect(villagerStructures([look, look], "summon villager").map(([id]) => id)).toEqual(["je2be:villager_nitwit_swamp"]);
    expect(villagerStructures([], '{"VillagerData":1}')).toHaveLength((villagerProfessions.length + 1) * villagerClothes.length);
    expect(villagerStructures([], "summon villager")).toEqual([]);
  });
});
