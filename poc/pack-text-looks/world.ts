// Builds the world in which the owner compares glyphs and languages of a resource pack on a real client (#2070).
//   node poc/pack-text-looks/world.ts <new file.mcworld>
import { pathToFileURL } from "node:url";
import { buildLooksWorld, looksCommand } from "../looks-world.ts";
import { answerTable, AREA, languageFiles, SPAWN } from "./candidates.ts";
import { glyphFiles } from "./glyphs.ts";
import { sceneScript } from "./scene.ts";

/** The caller holds the lock of the server tests. */
export const buildWorld = (output: string): Promise<void> => buildLooksWorld({
  namespace: "poc_pack_text", name: "Silkport 見比べ 文字と絵 (#2070)", description: "Glyphs and languages to compare", area: AREA, spawn: SPAWN,
  resource: {...glyphFiles(), ...languageFiles}, behavior: {"scripts/main.js": sceneScript},
}, output);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await looksCommand(buildWorld, answerTable);
