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
 * Record again with `node tools/record-saved-data.ts [version…]`. The comparison is in docs/findings/23-….
 */
const record = JSON.parse(readFileSync(join(recordDirectory, "record.json"), "utf8")) as Record<string, VersionRecord>;
const versions = javaGrammarSources().map(({ version }) => version), latest = versions.at(-1)!;

type Reading = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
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
  const { settings: { settings }, entities } = reading;
  return {
    dimensions: reading.dimensions,
    scoreboard: mapValues(reading.scoreboard, ({ criterion, renderType, enabled, display, scores }: Reading) => ({ criterion, renderType, enabled, slots: display?.slots ?? [], scores })),
    teams: mapValues(reading.teams, ({ members, options }: Reading) => ({ members, options: Object.fromEntries(Object.entries(options).filter(([key, value]) => teamDefaults[key] !== value)) })),
    gameRules: Object.fromEntries(["dodaylightcycle", "domobspawning", "doweathercycle", "dofiretick", "keepinventory", "mobgriefing", "randomtickspeed", "doimmediaterespawn", "spawnradius", "commandblockoutput"].map(key => [key, reading.gameRules.settings[key]])),
    maxBlockModifications: reading.gameRules.maxBlockModifications,
    settings: { Time: settings.Time, rainLevel: settings.rainLevel, lightningLevel: settings.lightningLevel, spawn: reading.settings.raisedSpawn?.y },
    border: Object.values(reading.worldBorders as Reading[]).filter(({ centerX }) => centerX).map(({ centerX, centerZ, lerpTarget, lerpTime }) => ({ centerX, centerZ, lerpTarget, moving: lerpTime > 0 })),
    forcedChunks: reading.forcedChunks, storage: reading.storage, datapacks: reading.datapacks,
    commandBlocks: mapValues(reading.commandBlocks, ({ customName: _text, ...block }: Reading) => block),
    savedBlocks: reading.savedBlocks, ticks: reading.ticks, loadBlocks: reading.loadBlocks,
    entities: mapValues(entities, ({ type, dimension, pos, equipment, frame, savedFrame, motif, facing, vehicle }: Reading) => ({ type, dimension, pos, equipment, frame, savedFrame, motif, facing, vehicle })),
  };
}

describe("worlds that Java saved (#1786)", () => {
  it("has a record of every supported version", () => {
    expect(Object.keys(record)).toEqual(versions);
    expect(versions.filter(version => !existsSync(recordedZip(version)))).toEqual([]);
  });
  const base = common(read(latest));
  it.each(versions)("reads the world of %s as that of the latest version", version => {
    expect(differences(common(read(version)), base)).toEqual([]);
  });
});
