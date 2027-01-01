// Builds the world in which the owner compares the stand-ins on a real client (#1901).
//   node poc/stand-in-looks/world.ts <new file.mcworld>
import { pathToFileURL } from "node:url";
import { buildLooksWorld, looksCommand } from "../looks-world.ts";
import { answerTable, AREA, candidates, clientFiles, definition, SPAWN } from "./candidates.ts";
import { sceneScript } from "./scene.ts";

/** The caller holds the lock of the server tests. */
export const buildWorld = (output: string): Promise<void> => buildLooksWorld({
  namespace: "poc_looks", name: "Silkport 見比べ (#1901)", description: "Stand-ins to compare", area: AREA, spawn: SPAWN, resource: clientFiles(),
  behavior: {"scripts/main.js": sceneScript, ...Object.fromEntries(candidates.filter(({nothing}) => !nothing).map(one => [`entities/candidate_${one.number}.json`, definition(one)]))},
}, output);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await looksCommand(buildWorld, answerTable);
