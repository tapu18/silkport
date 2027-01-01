// #2054: which events BDS sends for the actions of java.json. JE2BE_RECORD=1 writes bedrock.json again.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { bedrockTrial, short, tables } from "./blocks.ts";
import type { ProbeTrial, Row } from "./probe.ts";
import { general, places, special, type Trial } from "./trials.ts";

const here = dirname(fileURLToPath(import.meta.url)), golden = join(here, "bedrock.json");
/** The Java items whose Bedrock ID no other item shares, by that ID. */
const shared = new Map<string, string[]>();
for (const {javaId, bedrockId} of tables.items) shared.set(short(bedrockId), [...shared.get(short(bedrockId)) ?? [], short(javaId)]);
const own = [...shared].filter(([, java]) => java.length === 1).map(([bedrock]) => bedrock).sort();
const bedrockOf = new Map([...shared].flatMap(([bedrock, java]) => java.map(id => [id, bedrock] as const)));

it("records the events of each action with each item (#2054)", async () => {
  const java = JSON.parse(readFileSync(join(here, "java.json"), "utf8")) as Record<string, string>;
  const consumables = java.eat!.split(" ");
  const javaItems = tables.items.map(row => short(row.javaId));
  const trial = (name: string, one: Trial, tried: readonly string[]): ProbeTrial => ({...bedrockTrial(name, one), tried: [...tried]});
  /** For work on some trials: only these, by name. */
  const only = process.env.JE2BE_USED_TRIALS?.split(",");
  const trials = [
    ...Object.entries(general).map(([name, t]) => trial(name, t, own)),
    // The items that Java counts there, and those that no click counts.
    ...Object.entries(places).map(([name, t]) => trial(name, t, java[name]!.split(" ").map(id => bedrockOf.get(id)!).filter(id => own.includes(id)))),
    ...Object.entries(special(javaItems, consumables)).map(([name, t]) => trial(name, t, t.items!.map(id => bedrockOf.get(id)!))),
  ].filter(({name}) => !only || only.includes(name));
  const pack = mkdtempSync(join(tmpdir(), "je2be-used-"));
  const result: Record<string, Record<string, string>> = {};
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"], define: {TRIALS: JSON.stringify(trials)}});
    const bds = await BedrockServer.start({behaviorPacks: [pack]});
    try {
      await bds.exec("tickingarea add 0 0 0 95 0 63 used_probe");
      bds.console("scriptevent probe:used run");
      const done = await bds.waitForLog(line => /USED_(DONE|FAILED)/.test(line), 800_000, "probe");
      expect(done).toContain("USED_DONE");
    } finally { await bds.stop(); }
    const rows = jsonLines<Row>(bds.log, "USED_ROW");
    console.log("ERRORS " + JSON.stringify(rows.filter(row => row.error).map(({trial, id, error}) => `${trial} ${id} ${error}`)).slice(0, 4000));
    for (const {trial, id, events} of rows) (result[trial] ??= {})[id] = events;
  } finally { rmSync(pack, {recursive: true, force: true}); }
  // The same events in one line, with `@` for the item of the action.
  const grouped = Object.fromEntries(Object.entries(result).map(([name, rows]) => {
    const byEvents: Record<string, string> = {};
    for (const [id, events] of Object.entries(rows).sort(([a], [b]) => a < b ? -1 : 1)) {
      const key = events.split(" ").map(event => event.replace(new RegExp(`:${id}$`), ":@")).join(" ");
      byEvents[key] = byEvents[key] ? `${byEvents[key]} ${id}` : id;
    }
    return [name, Object.fromEntries(Object.entries(byEvents).sort(([a], [b]) => a < b ? -1 : 1))];
  }));
  const recorded = () => JSON.parse(readFileSync(golden, "utf8")) as Record<string, unknown>;
  if (process.env.JE2BE_RECORD) writeFileSync(golden, JSON.stringify(only ? {...recorded(), ...grouped} : grouped, null, 2) + "\n");
  expect(only ? {...recorded(), ...grouped} : grouped).toEqual(recorded());
}, 900_000);
