import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { collectDatapacks, fixedJavaDataVersion } from "@je2be/converter";
import { MappingLookup, nbt, writeNbt } from "@je2be/core";
import { paths } from "../paths.ts";
import { writeUnloadedPack } from "./cases.ts";

const mappings = new MappingLookup({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [], items: [] });

type Result = ReturnType<typeof collectDatapacks>;

/** Convert the pack of the cases in a world of the fixed version, or of an earlier one. With `commandsJson`, lines are read with that grammar. */
export function convertCases(earlier?: { version: string; dataVersion: number; packFormat: number; packMinor: number }, commandsJson?: string, builtin: string[] = []): Result {
  const world = mkdtempSync(join(tmpdir(), "je2be-unloaded-")), pack = join(world, "datapacks/probe");
  try {
    const enabled = ["vanilla", ...builtin, "file/probe"].map(id => nbt.string(id));
    const data = nbt.compound({ DataVersion: nbt.int(earlier?.dataVersion ?? fixedJavaDataVersion), DataPacks: nbt.compound({ Enabled: nbt.list("string", enabled), Disabled: nbt.list("string", []) }) });
    mkdirSync(dirname(pack), { recursive: true });
    writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: data }) }, "java")));
    writeUnloadedPack(pack, earlier);
    return collectDatapacks(world, { mappings, blocksJson: paths.blocksReport, ...(commandsJson !== undefined && { overrides: { commandsJson } }) });
  } finally { rmSync(world, { recursive: true, force: true }); }
}

/** The cases that the converter reports with this reason. */
export const reported = (result: Result, reason: string): string[] =>
  [...new Set(result.report.diagnostics.filter(one => one.reason === reason).map(one => /functions?\/(.*)\.mcfunction/.exec(one.path)![1]!))].sort();
export const keptFunctions = (result: Result): string[] => Object.keys(result.packs[0]!.functions).map(id => id.slice("t:".length));
