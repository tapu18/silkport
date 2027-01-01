import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { javaGrammarSources } from "@je2be/converter";
import { differences, readings, recordedZip } from "./saved-data/read.ts";
import { recordDirectory, type VersionRecord } from "./saved-data/record.ts";

/**
 * The readers of the converter on the worlds that every supported version saved after the same commands (#1786).
 * Record again with `node tools/record-saved-data.ts [version…]`. The comparison is in docs/findings/23-Java-版別シナリオの記録-216/1786-saved-data-by-version.md.
 */
const record = JSON.parse(readFileSync(join(recordDirectory, "record.json"), "utf8")) as Record<string, VersionRecord>;
const versions = javaGrammarSources().map(({ version }) => version), latest = versions.at(-1)!;

type Reading = Record<string, any>;
function read(version: string): Reading {
  const directory = mkdtempSync(join(tmpdir(), "je2be-saved-data-"));
  try {
    new AdmZip(recordedZip(version)).extractAllTo(directory, true);
    return readings(directory);
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

const teamDefaults: Record<string, string> = { friendlyFire: "true", seeFriendlyInvisibles: "true", collisionRule: "always", nametagVisibility: "always", deathMessageVisibility: "always", color: "reset" };
const mapValues = <T, R>(values: Record<string, T>, change: (value: T, key: string) => R) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, change(value, key)]));

/** What the same commands have to give on every version. Reasons, sources and what only some versions can save are left out. */
function common(reading: Reading) {
  const { settings: { settings }, entities, schedules: { schedules, report } } = reading;
  return {
    dimensions: reading.dimensions,
    scoreboard: mapValues(reading.scoreboard, ({ criterion, renderType, enabled, display, scores }: Reading) => ({ criterion, renderType, enabled, slots: display?.slots ?? [], scores })),
    teams: mapValues(reading.teams, ({ members, options }: Reading) => ({ members, options: Object.fromEntries(Object.entries(options).filter(([key, value]) => teamDefaults[key] !== value)) })),
    gameRules: Object.fromEntries(["dodaylightcycle", "domobspawning", "doweathercycle", "dofiretick", "keepinventory", "mobgriefing", "randomtickspeed", "doimmediaterespawn", "spawnradius", "commandblockoutput"].map(key => [key, reading.gameRules.settings[key]])),
    maxBlockModifications: reading.gameRules.maxBlockModifications,
    settings: { Time: settings.Time, rainLevel: settings.rainLevel, lightningLevel: settings.lightningLevel, spawn: reading.settings.raisedSpawn?.y },
    border: Object.values(reading.worldBorders as Reading[]).filter(({ centerX }) => centerX).map(({ centerX, centerZ, lerpTarget, lerpTime }) => ({ centerX, centerZ, lerpTarget, moving: lerpTime > 0 })),
    forcedChunks: reading.forcedChunks, storage: reading.storage, bossbars: { bars: reading.bossbars.bars, restored: reading.bossbars.report.restored, errors: reading.bossbars.report.errors }, datapacks: reading.datapacks,
    // The worlds ran for a few ticks more or less before they were saved.
    schedules: { targets: schedules.map(([target]: [string]) => target), inTime: schedules.every(([, ticks]: [string, number]) => ticks > 9900 && ticks <= 10000), errors: report.errors },
    commandBlocks: mapValues(reading.commandBlocks, ({ customName: _text, ...block }: Reading) => block),
    savedBlocks: reading.savedBlocks, ticks: reading.ticks, loadBlocks: reading.loadBlocks,
    // Scale moves the sheep, and from 1.21.2 on the stand of the test does not take the chestplate.
    entities: mapValues(Object.fromEntries(Object.entries(entities as Record<string, Reading>).filter(([tag]) => !changedTypes.has(tag))), ({ type, dimension, pos, equipment = [], savedFrame, motif, facing, vehicle, initialState }, tag) => ({
      type, dimension, pos: tag === "sheep" ? undefined : pos, savedFrame, motif, facing, vehicle, name: initialState?.name?.display,
      equipment: Object.fromEntries((equipment as Reading[]).filter(({ slot }) => tag !== "stand" || slot !== "Chest").map(({ slot, ...item }) => [slot, item])),
    })),
    equipmentReports: (reading.entityReport.fields as string[]).filter(line => /equipment\./.test(line) && !/pig/.test(line)),
  };
}

/** Types that came later, and the boat, which 1.21.2 split by wood (#879). */
const changedTypes = new Set(["bogged", "copper_golem", "happy_ghast", "mannequin"]);

/** What the readers miss in older worlds: the last version concerned and the differences from the latest version. The PR of the issue removes its row. */
const gaps: { issue: number; until: string; differences: string[] }[] = [
  { issue: 1783, until: "1.20.1", differences: ["below_name", "list", "sidebar"].map(slot => `scoreboard.s.${slot}.slots: + ${slot}`) },
  { issue: 1827, until: "1.20.4", differences: [
    "entities.zombie.equipment.Chest.damage: undefined → 5",
    ...["armor_stand", "zombie"].flatMap(type => [["Chest", "iron_chestplate"], ["Mainhand", "iron_sword"], ["Offhand", "shield"]].map(([slot, item]) => `equipmentReports: - minecraft:${type} equipment.${slot}: minecraft:${item} の追加データを省略`)),
  ] },
  { issue: 1828, until: "1.20.4", differences: ['entities.horse.equipment.Chest: {"type":"minecraft:iron_horse_armor","count":1} → undefined'] },
  { issue: 1828, until: "1.21.4", differences: [["Body", "iron_horse_armor"], ["Saddle", "saddle"]].map(([slot, item]) => `equipmentReports: + minecraft:horse equipment.${slot}: minecraft:${item} のスロットまたはデータ値は未対応`) },
  { issue: 1829, until: "1.20.4", differences: ['entities.command_cart.name: "@" → undefined'] },
];

describe("worlds that Java saved (#1786)", () => {
  it("has a record of every supported version", () => {
    expect(Object.keys(record)).toEqual(versions);
    expect(versions.filter(version => !existsSync(recordedZip(version)))).toEqual([]);
  });
  const base = common(read(latest));
  it("reads the saved boss bar with the values that the commands set (#657)", () => {
    expect(base.bossbars).toEqual({ bars: { "w:bar": { Name: "Bar", Value: 20, Max: 50, Visible: 0, Color: "red", Overlay: "notched_6", Players: [] } }, restored: [{ id: "w:bar", players: 0 }], errors: [] });
  });
  it("reads the saved schedule entry with the ticks that are left (#1830)", () => {
    expect(base.schedules).toEqual({ targets: ["w:later"], inTime: true, errors: [] });
  });
  it.each(versions)("reads the world of %s as that of the latest version", version => {
    const known = gaps.filter(({ until }) => versions.indexOf(version) <= versions.indexOf(until)).flatMap(gap => gap.differences);
    expect(differences(common(read(version)), base).sort()).toEqual(known.sort());
  });
});
