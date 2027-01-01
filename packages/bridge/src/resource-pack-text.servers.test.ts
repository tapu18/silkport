// #2069: the texts that a converted world hands to BE, when the fonts and languages of its resource pack draw them.
// BDS passes `titleraw` on to clients as it is (poc/pack-text/results.client.json), and does not check the language files.
import AdmZip from "adm-zip";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { collectWarnings, convertWorld } from "@je2be/converter";
import { CommandParser, serializeCommandIR, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { paths } from "./paths.ts";
import { probe } from "./runtime-probe.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { scenarioJavaVersion } from "./scenario/java-version.ts";
import { withSimulatedPlayer } from "./simulated-player.ts";

const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}; java: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);

const moves = {"\u8001": -3, "\u8002": 16, "\u8003": -158, "\u8004": 100};
const english = {"probe:s.-3": "\u8001", "probe:s.16": "\u8002", "probe:s.-158": "\u8003", "probe:s.100": "\u8004", "probe:win": "%s\u8002WIN", "probe:close": "Sneak to close"};
const japanese = {"probe:close": "スニークで閉じる"};
function resourcePack(): Buffer {
  const zip = new AdmZip(), add = (path: string, value: unknown) => zip.addFile(path, Buffer.from(typeof value === "string" ? value : JSON.stringify(value)));
  add("pack.mcmeta", {pack: {pack_format: 22, description: "texts"}});
  add("assets/probe/font/art.json", {providers: [
    {type: "space", advances: moves}, {type: "bitmap", file: "probe:letters.png", height: 48, ascent: 8, chars: ["ABC"]}, {type: "bitmap", file: "probe:back.png", height: 256, ascent: 8, chars: ["\u80cc"]},
  ]});
  add("assets/probe/lang/en_us.json", english);
  add("assets/probe/lang/ja_jp.json", japanese);
  add("assets/minecraft/shaders/core/rendertype_text.vsh", "void main() {}");
  return zip.toBuffer();
}

const line = JSON.stringify([{text: "\u80ccA", font: "probe:art", color: "#180000"}, {translate: "probe:s.16"}, {translate: "probe:win", with: ["B"]}, {translate: "probe:s.-158"}, "\u8001C", {translate: "probe:close"}]);
const functions = {
  "texts:store": [`data modify storage texts:screen text set value '${line}'`],
  "texts:direct": [`title @a title ${line}`],
  "texts:stored": [`title @a actionbar {"storage":"texts:screen","nbt":"text","interpret":true}`],
  "texts:inherited": [`data modify storage texts:screen part set value '{"translate":"probe:s.100","extra":["\u8002A"]}'`, `title @a subtitle [{"text":"B","font":"probe:art"},{"storage":"texts:screen","nbt":"part","interpret":true}]`],
  "texts:macro": ["function texts:fill {n:16}"],
  "texts:fill": [`$title @a title [{"text":"A","font":"probe:art"},{"translate":"probe:s.$(n)"},"B"]`],
};
const runs = ["store", "direct", "stored", "inherited", "macro"].map(name => `function texts:${name}`);

it("hands BE readable texts for the fonts and languages of a bundled resource pack (#2069)", async () => {
  const dir = mkdtempSync(join(paths.servers, "resource-pack-text-"));
  try {
    const version = await scenarioJavaVersion({version: "1.20.4"}), datapack = {functions};
    const java = await startScenarioJava(datapack, version), world = java.worldDirectory, out = join(dir, "converted");
    try {
      await loadScenarioDatapack(java, datapack, [], version);
      await java.dump({});
    } finally { await java.stop(); }
    writeFileSync(join(world, "resources.zip"), resourcePack());

    const report = convertWorld(world, out, {java: paths.java, chunkerJar, rewrite: {commandsJson: paths.commandsReport, blocksJson: paths.blocksReport, mappingsJson: paths.mappings}});
    const warnings = collectWarnings(report);
    expect(warnings.filter(({code}) => code === "WORLD_RESOURCE_PACK_TEXT").map(({detail}) => detail)).toEqual([
      "フォント probe:art の、1行に収まらない文字 U+80CC は表示しない",
      expect.stringContaining("rendertype_text"),
    ]);
    expect(JSON.stringify(report.datapacks.diagnostics)).toContain("1行に収まらない文字 背（U+80CC） を落とした");

    const texts = join(out, "resource_packs/je2be_text/texts");
    const languages = JSON.parse(readFileSync(join(texts, "languages.json"), "utf8")) as string[];
    expect(readdirSync(texts).sort()).toEqual(["languages.json", ...languages.map(code => `${code}.lang`)].sort());
    for (const code of languages) expect(readFileSync(join(texts, `${code}.lang`), "utf8"), code).toBe(`probe:close=${code === "ja_JP" ? "スニークで閉じる" : "Sneak to close"}\n`);
    expect(languages).toEqual(expect.arrayContaining(["en_US", "ja_JP"]));

    const pack = join(out, "behavior_packs", "je2be_init"), manifestPath = join(pack, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
    const irs = Object.fromEntries(runs.map(command => {
      const parsed = parser.parse(command);
      if (!parsed.ok) throw Error(parsed.error.message);
      return [command, serializeCommandIR({grammarVersion: config.java.version, textFormat: "snbt", ir: toCommandIR(command, parsed.nodes)})];
    }));
    writeFileSync(join(pack, "scripts", "probe.js"), `
import { RuntimeSession, session, deserializeCommandIR } from "./main.js";
import { system } from "@minecraft/server";
let sent = [];
const delegate = RuntimeSession.prototype.native;
RuntimeSession.prototype.native = function(context, command) {
  const result = delegate.call(this, context, command);
  sent.push([command.command, result]);
  return result;
};
system.afterEvents.scriptEventReceive.subscribe(event => {
  if (event.id !== "je2be:probe") return;
  const req = JSON.parse(event.message);
  let ok = true, result, error;
  sent = [];
  try { session.execute(deserializeCommandIR(${JSON.stringify(irs)}[req.command]).document.ir); result = sent; } catch (e) { ok = false; error = String(e); }
  console.warn("JE2BE_PROBE " + JSON.stringify({id: req.id, ok, result, error}));
});`);
    await withSimulatedPlayer("Reader", async bds => {
      await bds.waitForLog(entry => entry.includes("[je2be] initialized"), 30_000, "converted world initialized");
      const shown: Record<string, unknown> = {};
      for (const command of runs) {
        const sent = await probe<[string, unknown][]>(bds, "run", {command});
        shown[command.split(":")[1]!] = sent.map(([native, result]) => {
          const [, place, rawtext] = /^titleraw @a (\w+) (.*)$/.exec(native) ?? [];
          expect(result, native).toEqual({success: true, result: 1});
          for (const hidden of [...Object.keys(moves), ...Object.keys(english).filter(key => key !== "probe:close")]) expect(native).not.toContain(hidden);
          return [place, JSON.parse(rawtext!).rawtext];
        });
      }
      const screen = [{text: "A  B  WIN  C"}, {translate: "probe:close"}];
      expect(shown).toEqual({
        store: [], direct: [["title", screen]], stored: [["actionbar", screen]],
        inherited: [["subtitle", [{text: "B    A"}]]], macro: [["title", [{text: "A  B"}]]],
      });
    }, out);
  } finally { rmSync(dir, {recursive: true, force: true}); }
}, 180_000);
