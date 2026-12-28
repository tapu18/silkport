import { existsSync, globSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AdmZip from "adm-zip";
import type { JavaGrammarRelease } from "@je2be/converter";
import { put, withServer } from "../datapack-json-1-20/probe.ts";
import { waitForJavaChunk } from "../java.ts";
import { worldSteps } from "./commands.ts";

export const recordDirectory = new URL("./worlds/", import.meta.url).pathname;
export interface VersionRecord {
  dataVersion: number;
  /** Steps that no form made on this version, with the answer of Java. */
  omitted: Record<string, string>;
  /** Steps made by a later form than the first. */
  forms: Record<string, number>;
}
const FAILED = /Unknown|Incorrect|Invalid|Expected|<--\[HERE\]|Unable|Could not|not loaded|No entity|is not|Can't|does not|No such|not found|Failed|Malformed|must be|No key|doesn't|trailing/i;

/** A region file with only the chunks to keep, whose bytes stay as Java wrote them. */
export function trimRegion(bytes: Buffer, keep: (index: number) => boolean): Buffer {
  const parts: Buffer[] = [], header = Buffer.alloc(8192);
  let sector = 2;
  for (let index = 0; index < 1024 && bytes.length >= 8192; index++) {
    const entry = bytes.readUInt32BE(index * 4), sectors = entry & 0xff, from = (entry >>> 8) * 4096;
    if (!sectors || !keep(index)) continue;
    const part = Buffer.alloc(sectors * 4096);
    bytes.copy(part, 0, from, Math.min(from + 4 + bytes.readUInt32BE(from), from + part.length));
    header.writeUInt32BE(sector << 8 | sectors, index * 4);
    bytes.copy(header, 4096 + index * 4, 4096 + index * 4, 4100 + index * 4);
    parts.push(part);
    sector += sectors;
  }
  return Buffer.concat([header, ...parts]);
}

/** What the converter reads, without the terrain around the two chunks of the commands. Other dimensions keep an empty region file. */
function saveWorld(world: string, output: string): void {
  const zip = new AdmZip();
  for (const path of globSync("**/*", { cwd: world }).sort()) {
    if (!statSync(join(world, path)).isFile()) continue;
    const kept = path === "level.dat" || /(?:^|\/)(?:data|entities|region|generated|datapacks)\//.test(path);
    if (!kept || /\/(?:poi)\//.test(path)) continue;
    const bytes = readFileSync(join(world, path)), region = /(?:^|\/)region\/([^/]+)$/.exec(path);
    if (region && !region[1]!.startsWith("r.0.0.")) continue;
    const overworld = path.startsWith("region/") || path.includes("minecraft/overworld/region/");
    zip.addFile(path, region ? trimRegion(bytes, index => overworld && (index === 2 || index === 3)) : /entities\/.+\.mca$/.test(path) ? trimRegion(bytes, () => true) : bytes);
  }
  mkdirSync(recordDirectory, { recursive: true });
  zip.writeZip(output);
}

export async function recordWorld(source: JavaGrammarRelease): Promise<void> {
  const packs = (root: string) => {
    const pack = join(root, "world");
    put(join(pack, "pack.mcmeta"), { pack: { description: "world", pack_format: source.packFormat, ...(source.packFormat >= 82 && { min_format: source.packFormat, max_format: source.packFormat }) } });
    put(join(pack, "data/w", source.functionDirectory, "later.mcfunction"), "say later\n");
    return [pack];
  };
  await withServer(source, packs, async java => {
    // Only once per chunk: a second `forceload add` that changes nothing makes 1.20 forget to save the first (measured here).
    for (const [dimension, x, z] of [["overworld", 32, 0], ["overworld", 48, 0], ["the_nether", 0, 0], ["the_end", 96, 0]] as const) {
      await java.exec(`execute in minecraft:${dimension} run forceload add ${x} ${z}`);
      await waitForJavaChunk(java, `minecraft:${dimension}`, [x, 0, z]);
    }
    const record: VersionRecord = { dataVersion: source.dataVersion, omitted: {}, forms: {} };
    for (const { id, forms } of worldSteps(source.dataVersion)) {
      let failure = "";
      for (const [index, command] of forms.entries()) {
        const answer = (await java.exec(command)).trim();
        failure = FAILED.test(answer) ? answer : "";
        if (failure) continue;
        if (index) record.forms[id] = index;
        break;
      }
      if (failure) record.omitted[id] = failure.slice(0, 160);
    }
    await java.waitGameTicks(15);
    await java.dump({});
    saveWorld(java.worldDirectory, join(recordDirectory, `${source.version}.zip`));
    const file = join(recordDirectory, "record.json");
    const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Record<string, VersionRecord> : {};
    all[source.version] = record;
    writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(all).sort(([, a], [, b]) => a.dataVersion - b.dataVersion)), null, 1) + "\n");
  });
}
