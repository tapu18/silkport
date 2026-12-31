// #1632: エンティティの定義に足したアニメーションコントローラーと Molang で状態を検知し、スクリプトに届くまでの tick 数を測る。
// JE2BE_MOLANG_RECORD=1 で results.json を書き直す。
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { controllers, hunterStates, playerStates, standInStates, watch } from "./states.ts";
import { vanillaDefinitions } from "./vanilla.ts";

type Row = {who: string; state: string; on: boolean} & Partial<Record<"script" | "tag" | "event" | "property", number>>;
type Pairs = {truth: string[]; pairs: string[]; afterScript: number; gaps: number[]};
const here = dirname(fileURLToPath(import.meta.url)), file = join(here, "results.json");

it("measures how late a script sees what Molang detects", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-molang-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
    const read = (name: string) => JSON.parse(readFileSync(join(here, `pack/entities/${name}.json`), "utf8"));
    mkdirSync(join(pack, "animation_controllers"));
    for (const [kind, states, definition] of [
      ["player", playerStates, vanillaDefinitions(paths.bedrockServer, "minecraft:player").at(-1)!.definition],
      ["stand_in", standInStates, read("stand_in")],
      ["hunter", hunterStates, read("hunter")],
    ] as const) {
      writeFileSync(join(pack, `entities/${kind}.json`), JSON.stringify(watch(definition, kind, states)));
      writeFileSync(join(pack, `animation_controllers/${kind}.json`), JSON.stringify(controllers(kind, states)));
    }
    const bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 47, 31]});
    try {
      bds.console("scriptevent probe:molang_start");
      await bds.waitForLog(line => /MOLANG_(DONE|FAILED)|ran with error/.test(line), 240_000, "probe");
    } finally { await bds.stop(); }
    if (process.env.JE2BE_MOLANG_LOG) writeFileSync(process.env.JE2BE_MOLANG_LOG, bds.log.join("\n"));
    expect(bds.log.filter(line => /MOLANG_(FAILED|BUILD|NOTE)/.test(line))).toEqual([]);
    const rows = jsonLines<Row>(bds.log, "MOLANG_ROW"), kinds = new Map<string, Row[]>();
    for (const row of rows) {
      const key = `${row.who} ${row.state} ${row.on}`;
      kinds.set(key, [...kinds.get(key) ?? [], row]);
    }
    // When a hunter picks its target differs from run to run, so its ticks count from the one in which a script sees it.
    const delays = Object.fromEntries([...kinds].sort(([a], [b]) => a < b ? -1 : 1).map(([key, all]) => [key, [...new Set(all.map(({script, tag, event, property, who}) => {
      const since = who === "hunter" ? script! : 0;
      return JSON.stringify({...(script !== undefined && {script: script - since}), tag: tag! - since, event: event! - since, property: property! - since});
    }))].map(text => JSON.parse(text))]));
    const result = {rounds: [...new Set([...kinds.values()].map(all => all.length))], delays, targets: [...new Set(jsonLines<Pairs>(bds.log, "MOLANG_PAIRS").map(row => JSON.stringify(row)))].map(text => JSON.parse(text))};
    if (process.env.JE2BE_MOLANG_RECORD) writeFileSync(file, `{\n"rounds": ${JSON.stringify(result.rounds)},\n"delays": {\n${Object.entries(delays).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")}\n},\n"targets": ${JSON.stringify(result.targets)}\n}\n`);
    expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 300_000);
