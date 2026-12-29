// Builds the world in which the owner compares the stand-ins on a real client (#1901).
//   node poc/stand-in-looks/world.ts <new file.mcworld>
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { MIN_ENGINE_VERSION, SCRIPT_API_VERSION } from "@je2be/converter";
import { nbt, readBedrockLevelDat, writeBedrockLevelDat } from "@je2be/core";
import { acquireServerTestLock } from "../../packages/bridge/src/server-test-lock.ts";
import { packageMcworld } from "../../packages/converter/src/convert-output.ts";
import { stableUuid } from "../../packages/converter/src/world-packs.ts";
import { answerTable, AREA, candidates, clientFiles, definition, SPAWN } from "./candidates.ts";
import { sceneScript } from "./scene.ts";

const NAME = "Silkport 見比べ (#1901)", version = [0, 1, 0];

function writeFiles(dir: string, files: Record<string, unknown>): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), {recursive: true});
    writeFileSync(join(dir, file), typeof content === "string" ? content : JSON.stringify(content, null, 2));
  }
}

/** Writes both packs under `dir` and returns what a world refers to them by. */
function writePacks(dir: string) {
  const client = clientFiles();
  const server = {"scripts/main.js": sceneScript, ...Object.fromEntries(candidates.filter(({nothing}) => !nothing).map(one => [`entities/candidate_${one.number}.json`, definition(one)]))};
  const resource = {pack_id: stableUuid("poc_looks resource:", JSON.stringify(client)), version};
  const behavior = {pack_id: stableUuid("poc_looks behavior:", JSON.stringify(server), resource.pack_id), version};
  const manifest = (ref: typeof resource, modules: object[], dependencies: object[]) => ({format_version: 2,
    header: {name: NAME, description: "Stand-ins to compare", uuid: ref.pack_id, version, min_engine_version: MIN_ENGINE_VERSION},
    modules: modules.map((module, index) => ({...module, uuid: stableUuid(`module ${index}:`, ref.pack_id), version})), dependencies});
  writeFiles(join(dir, "resource"), {...client, "manifest.json": manifest(resource, [{type: "resources"}], [])});
  writeFiles(join(dir, "behavior"), {...server, "manifest.json": manifest(behavior, [{type: "data"}, {type: "script", language: "javascript", entry: "scripts/main.js"}],
    [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}, {uuid: resource.pack_id, version}])});
  return {resource, behavior};
}

/** The caller holds the lock of the server tests. */
export async function buildWorld(output: string): Promise<void> {
  if (existsSync(output)) throw new Error(`${output} があります`);
  const work = mkdtempSync(join(tmpdir(), "je2be-looks-"));
  try {
    const packs = join(work, "packs"), world = join(work, "world"), refs = writePacks(packs);
    const bds = await BedrockServer.start({behaviorPacks: [join(packs, "behavior")], tickingArea: AREA});
    try {
      bds.console("scriptevent poc_looks:build");
      await bds.waitForLog(line => line.includes('LOOKS {"built"'), 30_000, "scene");
      const [built] = jsonLines<{built: boolean; error?: string}>(bds.log, "LOOKS");
      if (!built?.built) throw new Error(`scene: ${built?.error}`);
      bds.console("tickingarea remove je2be");
      await bds.waitTicks(20);
    } finally { await bds.stop(); }
    // Leave out the packs and settings that only the bridge needs.
    cpSync(join(paths.bedrockServer, "worlds", "je2be-test"), world, {recursive: true});
    for (const name of ["behavior_packs", "resource_packs"]) rmSync(join(world, name), {recursive: true, force: true});
    for (const kind of ["behavior", "resource"] as const) {
      cpSync(join(packs, kind), join(world, `${kind}_packs`, "poc_looks"), {recursive: true});
      writeFileSync(join(world, `world_${kind}_packs.json`), JSON.stringify([refs[kind]]));
    }
    const file = join(world, "level.dat"), level = readBedrockLevelDat(new Uint8Array(readFileSync(file))), root = level.root.tag.value;
    root.delete("experiments");
    root.set("LevelName", nbt.string(NAME));
    root.set("GameType", nbt.int(2));
    for (const axis of ["X", "Y", "Z"] as const) root.set(`Spawn${axis}`, nbt.int(Math.floor(SPAWN[axis.toLowerCase() as "x" | "y" | "z"])));
    writeFileSync(file, writeBedrockLevelDat(level));
    writeFileSync(join(world, "levelname.txt"), NAME);
    mkdirSync(dirname(output), {recursive: true});
    packageMcworld(world, output);
  } finally { rmSync(work, {recursive: true, force: true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [output] = process.argv.slice(2);
  if (!output?.endsWith(".mcworld")) throw new Error("usage: node poc/stand-in-looks/world.ts <new file.mcworld>");
  const release = await acquireServerTestLock();
  try { await buildWorld(resolve(output)); } finally { release(); }
  console.log(`${resolve(output)}\n\n${answerTable()}`);
}
