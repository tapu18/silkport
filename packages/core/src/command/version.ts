// 版による書き方の違い。
import type { WindBurstRules } from "../features/entity/wind-burst.ts";
import type { PotionRules } from "../features/item/potion.ts";
import type { TextFormat } from "./arguments.ts";

/**
 * テキスト（minecraft:component）の書き方が JSON から SNBT に変わった最初の DataVersion（1.21.5）。
 * 1.21.4 / 1.21.5 の実サーバーで確認（#58、versioned-grammar.servers.test.ts）。
 */
export const SNBT_TEXT_DATA_VERSION = 4325;
/** Java 1.20.5, the first release with item components. */
const ITEM_COMPONENTS_DATA_VERSION = 3837;
export const SNBT_TEXT_PACK_FORMAT = 71;

/**
 * Whether items turn lists of bytes, ints or longs in `custom_data` into arrays: Java 1.20.5 to 1.21.4 (#1619).
 * Up to 1.20.4 the `tag` keeps them, and 1.21.5 keeps the lists again.
 */
export const itemListsBecomeArrays = (dataVersion: number | undefined): boolean =>
  dataVersion !== undefined && dataVersion >= ITEM_COMPONENTS_DATA_VERSION && dataVersion < SNBT_TEXT_DATA_VERSION;

/** Whether a bundle lists the count of a single item: up to Java 1.21.11 (#1762, packages/bridge/src/bundle-count.servers.test.ts). */
export const bundlesListOne = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 4786;

/** Whether `team leave` gives how many it names, not how many were in a team: up to Java 26.2 (#1976, scenarios/datapack/team-wildcard). */
export const teamLeaveCountsAll = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 5023;

/** Whether a summon puts only living entities into the `Team` of its NBT: up to Java 26.2 (#2164, scenarios/datapack/summon-team). */
export const summonTeamOnlyLiving = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 5023;

/** Whether placing a lily pad or frogspawn adds nothing to `minecraft.used`: up to Java 26.3 (#994, poc/used-items). */
export const uncountedWaterPlants = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 5136;

/**
 * Whether fractions written into byte arrays wrap instead of stopping at the ends of the range, and floats written into
 * long arrays are truncated, not floored: up to Java 26.3 (#2191, scenarios/datapack/storage-arrays).
 */
export const oldArrayFractions = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 5136;

/**
 * Whether the eyes of an interaction stay at its feet whatever its size: up to Java 1.21.1 (#1738,
 * docs/findings/55-interaction-のクリックと当たり判定-490/1738-eye-height.md).
 */
export const lowInteractionEyes = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 4080;

/** Whether every boat is a `boat` or `chest_boat` with its wood in `Type`: up to Java 1.21.1 (#879). */
export const singleBoatType = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 4080;

/**
 * Whether containers are locked by `Lock`, the name of an item, instead of the predicate in `lock`: up to Java 1.21.1
 * (#1089, poc/container-lock).
 */
export const locksByName = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 4080;

/**
 * Whether a mob that turns into another one, or splits, keeps its name but not its tags, team and effects: up to Java 1.21.1
 * (#2286, docs/findings/05-コマンドの意味の違い/2286-mob-changes.md).
 */
export const changedMobsKeepLittle = (dataVersion: number | undefined): boolean => dataVersion !== undefined && dataVersion < 4080;

/** The versions whose babies and rabbits have other eye heights than the newest: 26.1, and all up to 1.21.11 (#801, poc/eye-height). */
export type OldEyeHeights = "26.1" | "1.21.11";
/** Undefined for the newest heights, since 26.2. */
export const oldEyeHeights = (dataVersion: number | undefined): OldEyeHeights | undefined =>
  dataVersion === undefined || dataVersion >= 4903 ? undefined : dataVersion >= 4786 ? "26.1" : "1.21.11";

/**
 * How a version spreads thrown potions, or undefined for the newest rules (#1790, docs/findings/04-Script-API/1790-custom-potions.md):
 * measured from the point of the hit since 1.21.2, from box to box since 1.21.6, clouds shorten custom effects since 1.21.5,
 * and since 26.3 the cloud of a potion that hit an entity appears at its feet (#1213).
 */
export function potionRules(dataVersion: number | undefined): PotionRules | undefined {
  if (dataVersion === undefined || dataVersion >= 5023) return;
  return {impact: dataVersion < 4080 ? "start" : "hit", distance: dataVersion < 4435 ? "feet" : "box", cloudScale: dataVersion < 4325 ? 1 : 0.25, cloud: "hit"};
}

/**
 * How the burst of a wind charge pushes, or undefined for the newest rules, since 1.21.6 (#1747, #1968,
 * #2116, docs/findings/04-Script-API/2116-wind-charge-hits.md). Up to 1.20.6 wind charges were an experiment.
 */
export function windBurstRules(dataVersion: number | undefined): WindBurstRules | undefined {
  if (dataVersion === undefined || dataVersion >= 4435) return;
  if (dataVersion >= 4080) return {origin: "hit", power: [1.2, 1.2], scale: 1.22, breeze: [3, 3], struck: "wide", spares: true};
  if (dataVersion < ITEM_COMPONENTS_DATA_VERSION) return {origin: "start", power: [3, 4], scale: 1, breeze: [3, 4], struck: "start", fromShooter: true};
  return dataVersion < 3953 ? {origin: "start", power: [1.2, 1.2], scale: 1.1, breeze: [3, 3], struck: "start", fromShooter: true} : {origin: "hit", power: [1.2, 1.2], scale: 1.22, breeze: [3, 3], struck: "start"};
}

/** The DataFix version of Java 26.3's `allow_op_features` gate for signs (#589, #1141). */
export const SIGN_GATE_DATA_VERSION = 5002;

/** How the Java version of the world loads the text of signs (#1141). */
export interface SignRules {
  /** Lines are strings of JSON, and a side that Java cannot decode stays as it was: up to 1.21.4. */
  json: boolean;
  /** Scores, selectors and values are resolved only on signs with `allow_op_features`: since 26.3. */
  gated: boolean;
  /** `nbt` components show compact SNBT: up to 1.21.11 (#840). */
  compact: boolean;
}
export const newestSignRules: SignRules = {json: false, gated: true, compact: false};
/** Undefined for the newest rules. */
export function signRules(dataVersion: number | undefined): SignRules | undefined {
  if (dataVersion === undefined || dataVersion >= SIGN_GATE_DATA_VERSION) return;
  return {json: dataVersion < SNBT_TEXT_DATA_VERSION, gated: false, compact: dataVersion < 4786};
}

/**
 * The rules that the runtime needs to know, by the DataVersion of the world. To add one, add a line here and read it where it
 * matters: everything between passes `VersionRules` on as it is (#2004, docs/runtime/command-ir.md).
 */
export const versionRuleTable = {
  /** Items turn number lists of `custom_data` into arrays (#1619). */
  itemListArrays: itemListsBecomeArrays,
  bundlesListOne,
  teamLeaveCountsAll,
  summonTeamOnlyLiving,
  uncountedWaterPlants,
  oldArrayFractions,
  lowInteractionEyes,
  singleBoatType,
  locksByName,
  changedMobsKeepLittle,
  oldEyeHeights,
  potionRules,
  windBurstRules,
  signRules,
} satisfies Record<string, (dataVersion: number | undefined) => unknown>;

type VersionRuleTable = typeof versionRuleTable;
/** What differs from the newest Java version. A rule that is as in the newest is left out. The values have to survive JSON. */
export type VersionRules = {readonly [K in keyof VersionRuleTable]?: Exclude<ReturnType<VersionRuleTable[K]>, false | undefined>};
export const versionRulesFor = (dataVersion: number | undefined): VersionRules => Object.fromEntries(
  Object.entries(versionRuleTable).map(([name, rule]) => [name, rule(dataVersion)]).filter(([, value]) => value !== undefined && value !== false));

/** DataVersion、なければ単体パックの形式から選ぶ。両方不明な手動指定時は最新（SNBT）。 */
export function textFormatFor(dataVersion: number | undefined, packFormat?: number): TextFormat {
  if (dataVersion !== undefined) return dataVersion < SNBT_TEXT_DATA_VERSION ? "json" : "snbt";
  return packFormat !== undefined && packFormat < SNBT_TEXT_PACK_FORMAT ? "json" : "snbt";
}
