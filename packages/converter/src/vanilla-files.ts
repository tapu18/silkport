import type AdmZip from "adm-zip";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fixedJavaVersion, grammarRoot } from "./java-grammars.ts";
import { bundledServer } from "./server-jar.ts";

/** The game's own resources of one Java version, by the path after `data/minecraft/` without `.json`, with the directories of Java 1.21 and later. */
export interface VanillaFiles {
  has(path: string): boolean;
  read(path: string): unknown;
}

const plural = /^(loot_table|item_modifier|predicate|advancement|recipe)s\//;
const loaded = new Map<string, VanillaFiles>();

/** Undefined when the server.jar of the version is not installed. The setup of a grammar leaves it there. */
export function vanillaFiles(version: string): VanillaFiles | undefined {
  const known = loaded.get(version);
  if (known) return known;
  const jars = [...(version === fixedJavaVersion ? [join(grammarRoot, "..", `java-${version}`, "server.jar")] : []), join(grammarRoot, version, "server", "server.jar")];
  const jar = jars.find(existsSync);
  if (!jar) return;
  const entries = new Map<string, AdmZip.IZipEntry>();
  for (const entry of bundledServer(jar).getEntries()) {
    const path = /^data\/minecraft\/(.+)\.json$/.exec(entry.entryName)?.[1];
    if (path !== undefined) entries.set(path.replace(plural, "$1/"), entry);
  }
  const files: VanillaFiles = {
    has: path => entries.has(path),
    read: path => { const entry = entries.get(path); return entry && JSON.parse(entry.getData().toString("utf8")) as unknown; },
  };
  loaded.set(version, files);
  return files;
}
