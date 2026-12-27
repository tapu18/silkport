import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { javaGrammarSources, setupJavaGrammar, type JavaGrammarInstallation } from "@je2be/converter";
import { measure, put, skippedFiles, withServer, writePacks } from "./datapack-json-1-20/probe.ts";

/**
 * How Java 1.20 to 1.20.4 read the JSON of data packs (#1669).
 */
const sources = ["1.20", "1.20.1", "1.20.2", "1.20.3", "1.20.4"].map(version => javaGrammarSources().find(source => source.version === version)!);

/** Write the game's own data of a version as a pack that replaces the data of the server it is put on. */
function writeVanilla(root: string, { version, serverDirectory }: JavaGrammarInstallation): { pack: string; files: number } {
  const inner = new AdmZip(join(serverDirectory, "server.jar")).getEntry(`META-INF/versions/${version}/server-${version}.jar`)!;
  const pack = join(root, "vanilla-old");
  let files = 0;
  put(join(pack, "pack.mcmeta"), { pack: { description: "old", pack_format: 15 } });
  for (const { entryName, getData } of new AdmZip(inner.getData()).getEntries().map(entry => ({ entryName: entry.entryName, getData: () => entry.getData() }))) {
    if (!/^data\/minecraft\/(?:advancements|loot_tables|recipes|tags)\/[\w/]+\.json$/.test(entryName)) continue;
    put(join(pack, entryName), getData().toString("utf8"));
    files++;
  }
  return { pack, files };
}

const golden = new URL("./datapack-json-1-20/java.json", import.meta.url);
function check(key: string, observed: unknown): void {
  const all = existsSync(golden) ? JSON.parse(readFileSync(golden, "utf8")) as Record<string, unknown> : {};
  if (process.env.JE2BE_RECORD === "1") {
    all[key] = observed;
    writeFileSync(golden, JSON.stringify(all, null, 1) + "\n");
  }
  expect(observed).toEqual(all[key]);
}

describe("datapack JSON of Java 1.20 to 1.20.4 (#1669)", () => {
  for (const source of sources) {
    it(`reads the probe files on Java ${source.version}`, async () => {
      check(source.version, await withServer(source, root => writePacks(root), java => measure(java)));
    });
  }

  it("reads the game's own files of 1.20.1 on Java 1.20.4", async () => {
    const old = await setupJavaGrammar(sources[1]!);
    let files = 0;
    const observed = await withServer(sources[4]!, root => {
      const written = writeVanilla(root, old);
      files = written.files;
      return [written.pack];
    }, java => ({
      files, skipped: [...skippedFiles(java.log, "minecraft")].sort(),
      tags: java.log.flatMap(line => /Couldn't load tag (\S+) as it is missing following references: (.*)/.exec(line)?.slice(1, 3).join(": ").replace(/ \(from [^)]*\)/g, "") ?? []).sort(),
    }));
    check("1.20.1 files on 1.20.4", observed);
  });
});
