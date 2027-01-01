// Builds a small world that the owner opens on a real client to compare candidates (#1901, #2070).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { MIN_ENGINE_VERSION, SCRIPT_API_VERSION } from "@je2be/converter";
import { nbt, readBedrockLevelDat, writeBedrockLevelDat } from "@je2be/core";
import { acquireServerTestLock } from "../packages/bridge/src/server-test-lock.ts";
import { packageMcworld } from "../packages/converter/src/convert-output.ts";
import { stableUuid } from "../packages/converter/src/world-packs.ts";

/** By path. What is neither a string nor a buffer is written as JSON. */
export type Files = Record<string, unknown>;
export interface LooksWorld {
  /** Of the packs and the script events. `scriptevent <namespace>:build` builds the scene, and the script then logs `LOOKS {"built":true}`. */
  namespace: string;
  name: string;
  description: string;
  /** With the script at `scripts/main.js` */
  behavior: Files;
  resource: Files;
  area: [number, number, number, number];
  spawn: {x: number; y: number; z: number};
}

const version = [0, 1, 0];

function writeFiles(dir: string, files: Files): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), {recursive: true});
    writeFileSync(join(dir, file), typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2));
  }
}

/** Writes both packs under `dir` and returns what a world refers to them by. */
function writePacks(dir: string, looks: LooksWorld) {
  const resource = {pack_id: stableUuid(`${looks.namespace} resource:`, JSON.stringify(looks.resource)), version};
  const behavior = {pack_id: stableUuid(`${looks.namespace} behavior:`, JSON.stringify(looks.behavior), resource.pack_id), version};
  const manifest = (ref: typeof resource, modules: object[], dependencies: object[]) => ({format_version: 2,
    header: {name: looks.name, description: looks.description, uuid: ref.pack_id, version, min_engine_version: MIN_ENGINE_VERSION},
    modules: modules.map((module, index) => ({...module, uuid: stableUuid(`module ${index}:`, ref.pack_id), version})), dependencies});
  writeFiles(join(dir, "resource"), {...looks.resource, "manifest.json": manifest(resource, [{type: "resources"}], [])});
  writeFiles(join(dir, "behavior"), {...looks.behavior, "manifest.json": manifest(behavior, [{type: "data"}, {type: "script", language: "javascript", entry: "scripts/main.js"}],
    [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}, {uuid: resource.pack_id, version}])});
  return {resource, behavior};
}

/** The caller holds the lock of the server tests. */
export async function buildLooksWorld(looks: LooksWorld, output: string): Promise<void> {
  if (existsSync(output)) throw new Error(`${output} があります`);
  const work = mkdtempSync(join(tmpdir(), "je2be-looks-"));
  try {
    const packs = join(work, "packs"), world = join(work, "world"), refs = writePacks(packs, looks);
    const bds = await BedrockServer.start({behaviorPacks: [join(packs, "behavior")], tickingArea: looks.area});
    try {
      bds.console(`scriptevent ${looks.namespace}:build`);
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
      cpSync(join(packs, kind), join(world, `${kind}_packs`, looks.namespace), {recursive: true});
      writeFileSync(join(world, `world_${kind}_packs.json`), JSON.stringify([refs[kind]]));
    }
    const file = join(world, "level.dat"), level = readBedrockLevelDat(new Uint8Array(readFileSync(file))), root = level.root.tag.value;
    root.delete("experiments");
    root.set("LevelName", nbt.string(looks.name));
    root.set("GameType", nbt.int(2));
    for (const axis of ["X", "Y", "Z"] as const) root.set(`Spawn${axis}`, nbt.int(Math.floor(looks.spawn[axis.toLowerCase() as "x" | "y" | "z"])));
    writeFileSync(file, writeBedrockLevelDat(level));
    writeFileSync(join(world, "levelname.txt"), looks.name);
    mkdirSync(dirname(output), {recursive: true});
    packageMcworld(world, output);
  } finally { rmSync(work, {recursive: true, force: true}); }
}

/** The command line of a world: writes it to the path given, and prints the table to fill in. */
export async function looksCommand(build: (output: string) => Promise<void>, answerTable: () => string): Promise<void> {
  const [output] = process.argv.slice(2);
  if (!output?.endsWith(".mcworld")) throw new Error(`usage: node ${process.argv[1]} <new file.mcworld>`);
  const release = await acquireServerTestLock();
  try { await build(resolve(output)); } finally { release(); }
  console.log(`${resolve(output)}\n\n${answerTable()}`);
}
