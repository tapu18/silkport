import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { collectWarnings, convertWorld } from "@je2be/converter";
import { CommandParser, serializeCommandIR, toCommandIR, type CommandTreeNode, type NbtTag } from "@je2be/core";
import { BedrockServer } from "../bedrock.ts";
import { JavaServer } from "../java.ts";
import { paths } from "../paths.ts";
import { rewriteResources } from "../rewrite-resources.ts";
import { probe } from "../runtime-probe.ts";
import { typed, typedSnbt, type DisplayItemRecord } from "./record.ts";
import { scenarioJavaVersion } from "../scenario/java-version.ts";

const config = JSON.parse(readFileSync(new URL("../../../../tools/servers.json", import.meta.url), "utf8")) as { chunker: { version: string }; java: { version: string } };
const forceload: [number, number, number, number] = [0, 0, 15, 15];

async function readItems(java: JavaServer, names: string[]): Promise<(string | null)[]> {
  const items: (string | null)[] = [];
  for (const index of names.keys()) {
    const answer = (await java.exec(`data get entity @e[tag=d${index},limit=1] item`)).trim();
    const value = /has the following entity data: ([\s\S]*)$/.exec(answer)?.[1];
    if (value === undefined && !/^Found no elements matching item$/.test(answer)) throw new Error(`${names[index]}: ${answer}`);
    items.push(value ?? null);
  }
  return items;
}

export interface SavedItems {
  /** The Java version that saves the items. */
  version: string;
  /** The `item` that `summon` writes, by case. */
  items: Record<string, string>;
  /** Cases with parts that stay as they were saved. */
  kept: Record<string, string[]>;
  readGolden: () => DisplayItemRecord;
  writeGolden: (record: DisplayItemRecord) => void;
}

/**
 * Saves item displays with an older Java, and compares what Java 26.3 reads from that world with the record, and with what the
 * converted world holds in BDS before and after a restart (#824, #1993).
 */
export async function compareSavedItems({ version, items, kept, readGolden, writeGolden }: SavedItems): Promise<void> {
  const names = Object.keys(items);
  const work = mkdtempSync(join(tmpdir(), "je2be-display-items-")), saved = join(work, "saved"), out = join(work, "bedrock");
  let java: JavaServer | undefined, bds: BedrockServer | undefined;
  try {
    const old = (await scenarioJavaVersion({ version }))!;
    java = await JavaServer.start({ runtime: old.runtime, forceload });
    for (const [index, name] of names.entries()) {
      expect(await java.exec(`summon item_display 8 -50 8 {Tags:["d${index}"],item:${items[name]}}`), name).toMatch(/Summoned/);
    }
    const before = await readItems(java, names), world = java.worldDirectory;
    await java.dump({});
    await java.stop(); java = undefined;
    cpSync(world, saved, { recursive: true });
    cpSync(world, join(work, "opened"), { recursive: true });

    java = await JavaServer.start({ world: join(work, "opened"), forceload });
    const after = await readItems(java, names);
    await java.stop(); java = undefined;
    const record: DisplayItemRecord = Object.fromEntries(names.map((name, index) => [name, { saved: before[index]!, upgraded: after[index]! }]));
    if (process.env.JE2BE_RECORD) writeGolden(record);
    const golden = readGolden();
    const values = (one: DisplayItemRecord) => Object.fromEntries(Object.entries(one).map(([name, item]) => [name, [typedSnbt(item.saved), typedSnbt(item.upgraded)]]));
    expect(values(record)).toEqual(values(golden));

    const report = convertWorld(saved, out, { java: paths.java, chunkerJar: join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`), rewrite: await rewriteResources() });
    expect(report.entities).toMatchObject({ scheduled: names.length, skipped: [] });
    expect(report.entities.fields.filter(({ field }) => field === "item")).toHaveLength(Object.keys(kept).length);
    expect(collectWarnings(report).some(({ code }) => code === "ENTITY_DISPLAY_ITEM")).toBe(true);

    const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, { textFormat: "snbt" });
    const reads = names.map((_, index) => {
      const command = `data modify storage probe:items d${index} set from entity @e[tag=d${index},limit=1] item`, parsed = parser.parse(command);
      if (!parsed.ok) throw new Error(parsed.error.message);
      return serializeCommandIR({ grammarVersion: config.java.version, textFormat: "snbt", ir: toCommandIR(command, parsed.nodes) });
    });
    const pack = join(out, "behavior_packs", "je2be_init"), manifestPath = join(pack, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { modules: { entry: string }[] };
    manifest.modules[0]!.entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts", "probe.js"), `
import { session, deserializeCommandIR } from "./main.js";
import { system } from "@minecraft/server";
const reads = ${JSON.stringify(reads)};
system.afterEvents.scriptEventReceive.subscribe(event => {
  if (event.id !== "je2be:probe") return;
  const req = JSON.parse(event.message);
  let ok = true, result, error;
  try {
    session.execute(deserializeCommandIR(reads[req.index]).document.ir);
    result = session.state.storage.values.get("probe:items")?.value.get("d" + req.index) ?? null;
  } catch (e) { ok = false; error = String(e); }
  console.warn("JE2BE_PROBE " + JSON.stringify({id: req.id, ok, result, error}, (key, value) => value instanceof Map ? {entries: [...value]}
    : value instanceof Int32Array ? [...value] : typeof value === "bigint" ? String(value) : value));
});`);
    bds = await BedrockServer.start({ world: out, worldSettings: "preserve", betaApis: false });
    await bds.waitForLog(line => line.includes("[je2be] initialized"), 30_000, "converted world initialized");
    const revive = (value: unknown): unknown => Array.isArray(value) ? value.map(revive) : value && typeof value === "object"
      ? "entries" in value ? new Map((value.entries as [string, unknown][]).map(([key, one]) => [key, revive(one)]))
        : Object.fromEntries(Object.entries(value).map(([key, one]) => [key, revive(one)])) : value;
    const observe = async () => {
      const found: Record<string, unknown> = {};
      for (const [index, name] of names.entries()) {
        if (kept[name]) continue;
        const item = revive(await probe(bds!, "item", { index })) as NbtTag | null;
        found[name] = item && typed(item);
      }
      return found;
    };
    const expected = Object.fromEntries(names.filter(name => !kept[name]).map(name => [name, typedSnbt(golden[name]!.upgraded)]));
    expect(await observe()).toEqual(expected);
    bds = await bds.restart();
    await expect.poll(() => probe(bds!, "item", { index: 0 }).then(() => true, () => false), { timeout: 30_000 }).toBe(true);
    expect(await observe()).toEqual(expected);
  } finally {
    await java?.stop();
    await bds?.stop();
    rmSync(work, { recursive: true, force: true });
  }
}
