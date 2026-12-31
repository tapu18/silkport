// The profession and the clothes of a villager (#1936, poc/villager-looks). Bedrock has no event for a nitwit or for clothes,
// but a structure file can name the component groups of the vanilla definition that a saved villager has.
import { buildMcstructure } from "../../bedrock/mcstructure.ts";
import { nbt, type NbtTag } from "../../nbt/nbt.ts";
import type { InitialStateIssue } from "./initial-equipment.ts";

/** Java's types in the order of Bedrock's `mark_variant`. */
export const villagerClothes = ["plains", "desert", "jungle", "savanna", "snow", "swamp", "taiga"] as const;
const worker = ["behavior_non_peasant", "work_schedule"], jobless = ["behavior_peasant", "basic_schedule"];
/** Java's professions in the order of Bedrock's `variant`, with the groups that the vanilla `become_` events add. */
const professions = {
  none: ["unskilled", ...jobless],
  farmer: ["farmer", "behavior_peasant", "farmer_schedule"], fisherman: ["fisherman", "behavior_non_peasant", "fisher_schedule"],
  shepherd: ["shepherd", ...worker], fletcher: ["fletcher", ...worker], librarian: ["librarian", "behavior_non_peasant", "librarian_schedule"],
  cartographer: ["cartographer", ...worker], cleric: ["cleric", ...worker], armorer: ["armorer", ...worker], weaponsmith: ["weaponsmith", ...worker],
  toolsmith: ["toolsmith", ...worker], butcher: ["butcher", ...worker], leatherworker: ["leatherworker", ...worker], mason: ["mason", ...worker],
  nitwit: ["nitwit", "behavior_peasant", "jobless_schedule"],
} as const;
export type VillagerProfession = keyof typeof professions;
export const villagerProfessions = Object.keys(professions) as VillagerProfession[];
export interface VillagerLook {
  /** A Bedrock baby gets its profession only when it grows up. */
  profession: VillagerProfession | "baby";
  clothes: typeof villagerClothes[number];
}

const field = "VillagerData";
/** Java's `VillagerData`. What is left out of it has Java's defaults: no profession and the clothes of the plains. */
export function readVillagerData(type: string, data: NbtTag, baby: boolean): {look?: VillagerLook; issues: InitialStateIssue[]} {
  if (type !== "minecraft:villager") return {issues: [{field, reason: `村人の職業・服装は ${type} では再現しない`}]};
  if (data.type !== "compound") return {issues: [{field, reason: "村人の職業・服装を読み取れない"}]};
  const issues: InitialStateIssue[] = [];
  const read = <T extends string>(key: string, known: readonly T[], fallback: T, label: string): T => {
    const tag = data.value.get(key);
    if (!tag) return fallback;
    const id = tag.type === "string" ? tag.value.replace(/^minecraft:/, "") : "", found = known.find(name => name === id);
    if (!found) issues.push({field: `${field}.${key}`, reason: `村人の${label}に BE で対応するものがない: ${tag.type === "string" ? tag.value : tag.type}`});
    return found ?? fallback;
  };
  const profession = read("profession", villagerProfessions, "none", "職業"), clothes = read("type", villagerClothes, "plains", "服装");
  const level = data.value.get("level");
  if (typeof level?.value === "number" && level.value > 1) issues.push({field: `${field}.level`, reason: "村人の取引レベルの復元は未対応"});
  if (baby && profession !== "none") issues.push({field: `${field}.profession`, reason: `村人の幼体の職業は再現しない: ${profession}`});
  return {look: {profession: baby ? "baby" : profession, clothes}, issues};
}

export const villagerStructureId = ({profession, clothes}: VillagerLook): string => `je2be:villager_${profession}_${clothes}`;

function villagerStructure({profession, clothes}: VillagerLook): Uint8Array {
  const floats = (values: number[]) => nbt.list("float", values.map(nbt.float));
  // Java villagers have one face, Bedrock six.
  const groups = ["villager_skin_0", ...profession === "baby" ? ["baby", "child_schedule"] : ["adult", "make_and_receive_love", ...professions[profession]],
    ...clothes === "plains" ? [] : [`${clothes}_villager`]];
  return buildMcstructure({size: [1, 1, 1], blocks: [], fillAir: false, entities: [nbt.compound({
    identifier: nbt.string("minecraft:villager_v2"), Pos: floats([0.5, 0, 0.5]), Rotation: floats([0, 0]), Motion: floats([0, 0, 0]), Tags: nbt.list("string", []),
    definitions: nbt.list("string", ["minecraft:villager_v2", ...groups].map(name => nbt.string("+" + name))),
    UniqueID: {type: "long", value: -4294967296n}, internalComponents: nbt.compound({}), Persistent: nbt.byte(1),
    // Bedrock reads these numbers from here and not from the groups.
    SkinID: nbt.int(0), MarkVariant: nbt.int(villagerClothes.indexOf(clothes)),
    // Without its age, a baby is an adult after a restart.
    ...(profession === "baby" ? {IsBaby: nbt.byte(1), Age: nbt.int(-24000)} : {Variant: nbt.int(villagerProfessions.indexOf(profession))}),
  })]});
}

/** The structures for saved villagers and for the commands in a text, which can name any of them. */
export function villagerStructures(saved: Iterable<VillagerLook>, commands: string): [string, Uint8Array][] {
  const looks = commands.includes(field) ? ([...villagerProfessions, "baby"] as const).flatMap(profession => villagerClothes.map((clothes): VillagerLook => ({profession, clothes}))) : [...saved];
  return [...new Map(looks.map(look => [villagerStructureId(look), look]))].map(([id, look]) => [id, villagerStructure(look)]);
}
