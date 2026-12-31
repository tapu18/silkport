// #1760: a resource pack with glyph pages and languages, and the texts shown with it. Everything here is made for the test.
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BedrockServer, paths } from "@je2be/bridge";
import { MIN_ENGINE_VERSION } from "@je2be/converter";
import { png } from "../../packages/converter/src/png-fixture.ts";
import { registerWorldPack } from "../../packages/converter/src/world-packs.ts";
import { samplePack, sampleCommand, sampleTexts, shapes, showText } from "./shapes.ts";

type Files = Record<string, string | Buffer>;

/** The pack a conversion could write: glyphs on private use pages, and the languages of the Java pack. */
export const validPack: Files = {
  "font/glyph_E2.png": png(256, 256, 255),
  // Cells of 128 pixels, for a picture larger than a letter.
  "font/glyph_E3.png": png(2048, 2048, 255),
  "texts/languages.json": JSON.stringify(["en_US", "ja_JP"]),
  "texts/en_US.lang": "probe:title.win=%1$s wins\nprobe:title.pass=Pass\n",
  "texts/ja_JP.lang": "probe:title.win=%1$sの勝ち\nprobe:title.pass=パス\n",
};

/** One broken file each, to know what "no errors" says about the valid pack. */
export const brokenFiles: Record<string, Files> = {
  "glyph: not an image": {"font/glyph_E2.png": Buffer.from("not an image")},
  "glyph: not a square": {"font/glyph_E2.png": png(200, 100, 255)},
  "lang: line without =": {"texts/en_US.lang": "this line has no value\n"},
  "languages.json: not JSON": {"texts/languages.json": "{"},
  "manifest: not JSON": {"manifest.json": "{"},
};

export const player = "Reader";
const cell = String.fromCodePoint(0xe200), large = String.fromCodePoint(0xe3ff);
const raw = (...parts: unknown[]) => JSON.stringify({rawtext: parts});

export const setup = ["scoreboard objectives add t dummy", `scoreboard players set "#n" t 33`];
export const commands: Record<string, string> = {
  "title: private use characters": `titleraw @a title ${raw({text: `${cell}${large}`})}`,
  "actionbar: glyphs, spaces and a score": `titleraw @a actionbar ${raw({text: `§f${cell}    `}, {score: {name: "#n", objective: "t"}}, {text: `   ${cell}`})}`,
  "title: key of the pack": `titleraw @a title ${raw({translate: "probe:title.pass"})}`,
  "subtitle: key with an argument": `titleraw @a subtitle ${raw({translate: "probe:title.win", with: {rawtext: [{text: "A"}]}})}`,
  "title: unknown key": `titleraw @a title ${raw({translate: "probe:title.missing"})}`,
  "title: empty text": `titleraw @a title ${raw({text: ""})}`,
  ...Object.fromEntries(shapes.flatMap(shape => Object.entries(sampleTexts).map(([name, text]) =>
    [`sample ${name}: ${shape}`, sampleCommand(name === "background" ? "title" : "actionbar", showText(text, samplePack, shape))]))),
};

/** A flat world with the resource pack. The caller removes the directory. */
export async function packWorld(files: Files): Promise<string> {
  const world = join(mkdtempSync(join(tmpdir(), "je2be-pack-text-")), "world");
  // The world of the server is the only one that has its settings.
  const bds = await BedrockServer.start({tickingArea: false});
  await bds.stop();
  cpSync(join(paths.bedrockServer, "worlds", "je2be-test"), world, {recursive: true});
  writePack(world, files);
  return world;
}

/** Put the resource pack in the world, in place of an earlier one. */
export function writePack(world: string, files: Files): void {
  rmSync(join(world, "resource_packs"), {recursive: true, force: true});
  const uuid = randomUUID(), root = join(world, "resource_packs", uuid);
  const manifest = JSON.stringify({
    format_version: 2, header: {name: "pack text", description: "#1760", uuid, version: [1, 0, 0], min_engine_version: MIN_ENGINE_VERSION},
    modules: [{type: "resources", uuid: randomUUID(), version: [1, 0, 0]}],
  });
  for (const [path, content] of Object.entries({"manifest.json": manifest, ...files})) {
    mkdirSync(dirname(join(root, path)), {recursive: true});
    writeFileSync(join(root, path), content);
  }
  writeFileSync(join(world, "world_resource_packs.json"), "[]");
  registerWorldPack(world, "resource", {pack_id: uuid, version: [1, 0, 0]});
}

/** Log lines of BDS that report a problem, without their time and the generated names. */
export const problems = (log: readonly string[]): string[] => log
  .filter(line => /\b(ERROR|WARN)\]/.test(line) || /\[(error|warning)\]/i.test(line))
  .map(line => line.replace(/^\[[^\]]*?(ERROR|WARN)\]/, "[$1]").replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "<uuid>"));
