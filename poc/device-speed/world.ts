// Builds the world that shows the speed of the device it is opened on (#1932).
//   node poc/device-speed/world.ts <new file.mcworld>
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { BedrockServer, paths } from "@je2be/bridge";
import { MIN_ENGINE_VERSION, SCRIPT_API_VERSION } from "@je2be/converter";
import { nbt, readBedrockLevelDat, writeBedrockLevelDat } from "@je2be/core";
import { acquireServerTestLock } from "../../packages/bridge/src/server-test-lock.ts";
import { packageMcworld } from "../../packages/converter/src/convert-output.ts";
import { stableUuid } from "../../packages/converter/src/world-packs.ts";

const NAME = "Silkport 速さの計測 (#1932)", version = [0, 1, 0];
const here = dirname(fileURLToPath(import.meta.url));

/** Writes the behavior pack into `dir` and returns what a world refers to it by. */
async function writePack(dir: string) {
  cpSync(join(here, "pack", "entities"), join(dir, "entities"), {recursive: true});
  await build({entryPoints: [join(here, "src", "main.ts")], outfile: join(dir, "scripts", "main.js"), bundle: true, format: "esm", external: ["@minecraft/server"]});
  const ref = {pack_id: stableUuid("device_speed:", readFileSync(join(dir, "scripts", "main.js"), "utf8")), version};
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({format_version: 2,
    header: {name: NAME, description: "Shows how long fixed work takes on this device", uuid: ref.pack_id, version, min_engine_version: MIN_ENGINE_VERSION},
    modules: [{type: "data"}, {type: "script", language: "javascript", entry: "scripts/main.js"}].map((module, index) => ({...module, uuid: stableUuid(`module ${index}:`, ref.pack_id), version})),
    dependencies: [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}]}, null, 2));
  return ref;
}

/** The caller holds the lock of the server tests. */
export async function buildWorld(output: string): Promise<void> {
  if (existsSync(output)) throw new Error(`${output} があります`);
  const work = mkdtempSync(join(tmpdir(), "je2be-speed-"));
  try {
    const world = join(work, "world");
    const bds = await BedrockServer.start({tickingArea: [0, 0, 15, 15]});
    try {
      for (const command of ["gamerule dodaylightcycle false", "gamerule doweathercycle false", "gamerule domobspawning false", "time set noon", "weather clear"]) {
        const {ok, error} = await bds.exec(command);
        if (!ok) throw new Error(`${command}: ${error}`);
      }
      bds.console("tickingarea remove je2be");
      await bds.waitTicks(20);
    } finally { await bds.stop(); }
    // Leave out the packs and settings that only the bridge needs.
    cpSync(join(paths.bedrockServer, "worlds", "je2be-test"), world, {recursive: true});
    for (const name of ["behavior_packs", "resource_packs"]) rmSync(join(world, name), {recursive: true, force: true});
    const ref = await writePack(join(world, "behavior_packs", "device_speed"));
    writeFileSync(join(world, "world_behavior_packs.json"), JSON.stringify([ref]));
    const file = join(world, "level.dat"), level = readBedrockLevelDat(new Uint8Array(readFileSync(file))), root = level.root.tag.value;
    root.delete("experiments");
    root.set("LevelName", nbt.string(NAME));
    root.set("GameType", nbt.int(2));
    for (const [axis, value] of [["X", 8], ["Y", -60], ["Z", 14]] as const) root.set(`Spawn${axis}`, nbt.int(value));
    writeFileSync(file, writeBedrockLevelDat(level));
    writeFileSync(join(world, "levelname.txt"), NAME);
    mkdirSync(dirname(output), {recursive: true});
    packageMcworld(world, output);
  } finally { rmSync(work, {recursive: true, force: true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [output] = process.argv.slice(2);
  if (!output?.endsWith(".mcworld")) throw new Error("usage: node poc/device-speed/world.ts <new file.mcworld>");
  const release = await acquireServerTestLock();
  try { await buildWorld(resolve(output)); } finally { release(); }
  console.log(resolve(output));
}
