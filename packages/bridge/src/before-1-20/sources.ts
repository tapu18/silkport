import type { JavaGrammarSource } from "@je2be/converter";

/**
 * Servers of the releases before 1.20 that #1671 compares, from Mojang's version manifest on 2026-12-28.
 * They stay out of tools/java-grammars.json: that list is what the converter accepts.
 */
export type OldSource = JavaGrammarSource & { dataVersion: number; packFormat: number };
const source = (version: string, dataVersion: number, packFormat: number, sha1: string): OldSource =>
  ({ version, dataVersion, packFormat, sha1, url: `https://piston-data.mojang.com/v1/objects/${sha1}/server.jar`, functionDirectory: "functions" });
export const oldSources = [
  source("1.18.2", 2975, 9, "c8f83c5655308435b3dcf03c06d9fe8740a77469"),
  source("1.19", 3105, 10, "e00c4052dac1d59a1188b2aa9d5a87113aaf1122"),
  source("1.19.1", 3117, 10, "8399e1211e95faa421c1507b322dbeae86d604df"),
  source("1.19.2", 3120, 10, "f69c284232d7c7580bd89a5a4931c3581eae1378"),
  source("1.19.3", 3218, 10, "c9df48efed58511cdd0213c56b9013a7b5c9ac1f"),
  source("1.19.4", 3337, 12, "8f3112a1049751cc472ec13e397eade5336ca7ae"),
];
