import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { versionRulesFor, versionRuleTable } from "@je2be/core";
import type { InitPackData } from "@je2be/core/host";
import { writeInitPack } from "../../converter/src/init-pack-writer.ts";
import { setVersionRules, versionRules } from "./version-rules.ts";

/** What stands between the definition of a rule and its use. */
const between = ["converter/src/convert.ts", "converter/src/init-pack-writer.ts", "runtime-host/src/data.d.ts", "runtime-host/src/main.ts"];
const source = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

it("brings a rule from the table to the runtime through the data of the pack (#2004)", async () => {
  const table: Record<string, (dataVersion: number | undefined) => unknown> = versionRuleTable;
  table.tryout = version => version !== undefined && version < 4000 && {reach: 3};
  const dir = mkdtempSync(join(tmpdir(), "je2be-version-rules-"));
  try {
    const read = async (dataVersion: number) => {
      writeInitPack(dir, {versionRules: versionRulesFor(dataVersion)});
      const script = readFileSync(join(dir, "behavior_packs/je2be_init/scripts/data.js"), "utf8");
      const data = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(script)}`) as InitPackData;
      setVersionRules(data.versionRules);
      return versionRules;
    };
    expect(await read(3955)).toEqual({...versionRulesFor(3955), tryout: {reach: 3}});
    expect(versionRules).toMatchObject({tryout: {reach: 3}, locksByName: true, oldEyeHeights: "1.21.11"});
    expect(await read(5023)).toEqual({});
  } finally {
    delete table.tryout;
    setVersionRules(undefined);
    rmSync(dir, {recursive: true, force: true});
  }
});

it.each(between)("%s passes the rules on without naming any (#2004)", file => {
  const text = source(file);
  expect(text).toContain("versionRules");
  expect(Object.keys(versionRuleTable).filter(name => new RegExp(`\\b${name}\\b`, "i").test(text))).toEqual([]);
});
