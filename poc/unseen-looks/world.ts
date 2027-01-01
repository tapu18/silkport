// Builds the world in which the owner looks at what no real client has shown yet (#2104), as a Java world and converted.
//   node poc/unseen-looks/world.ts <new directory>
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { type ConvertReport } from "@je2be/converter";
import { nbt, readNbt, writeNbt } from "@je2be/core";
import { buildConvertedWorld } from "../../packages/bridge/src/scenario/run.ts";
import { acquireServerTestLock } from "../../packages/bridge/src/server-test-lock.ts";
import { packageMcworld } from "../../packages/converter/src/convert-output.ts";
import { writeWorldZip } from "../../packages/converter/src/zip.ts";
import { build, chunks, datapack, load, mapColors, MAPS, NAME, questions } from "./stations.ts";

export const FILES = {bedrock: "unseen-looks.mcworld", java: "unseen-looks-java.zip", questions: "questions.md", report: "convert-report.json"} as const;

/** What commands cannot do: the pictures of the maps, and the settings of a world that a player opens. */
function finishJavaWorld(world: string): void {
  const file = join(world, "level.dat"), {tag} = readNbt(gunzipSync(readFileSync(file)), "java"), data = tag.type === "compound" ? tag.value.get("Data") : undefined;
  if (data?.type !== "compound") throw new Error("level.dat has no Data");
  data.value.set("LevelName", nbt.string(NAME));
  data.value.set("GameType", nbt.int(2));
  data.value.set("allowCommands", nbt.byte(1));
  writeFileSync(file, gzipSync(writeNbt({name: "", tag}, "java")));
  const version = data.value.get("DataVersion"), maps = join(world, "data/minecraft/maps");
  if (version?.type !== "int") throw new Error("level.dat has no DataVersion");
  mkdirSync(maps, {recursive: true});
  for (const [name, id] of Object.entries(MAPS)) writeFileSync(join(maps, `${id}.dat`), gzipSync(writeNbt({name: "", tag: nbt.compound({
    DataVersion: version,
    data: nbt.compound({dimension: nbt.string("minecraft:overworld"), xCenter: nbt.int(0), zCenter: nbt.int(0), scale: nbt.byte(0), trackingPosition: nbt.byte(0), unlimitedTracking: nbt.byte(0), locked: nbt.byte(1),
      colors: {type: "byteArray", value: mapColors(name as keyof typeof MAPS)}}),
  })}, "java")));
}

/** Writes the files into a new directory. The caller holds the lock of the server tests. */
export async function buildWorld(output: string): Promise<ConvertReport> {
  if (existsSync(output)) throw new Error(`${output} があります`);
  const log: string[] = [];
  const {work, world, report} = await buildConvertedWorld({description: "", setup: load, javaWaitForChunks: chunks.map(pos => ({dimension: "minecraft:overworld", pos})), datapack,
    actions: [...build, "scoreboard players set #made looks 0"].map(run => ({run})), observe: {}}, log, java => {
    // Java answers a command that parses but does nothing with a sentence, not with an error.
    const failed = log.filter(entry => /\n.*(not loaded|Could not|No blocks|Unable|outside of the world|Too many)/.test(entry));
    if (failed.length) throw new Error(failed.join("\n"));
    finishJavaWorld(java);
    return [];
  });
  try {
    mkdirSync(output, {recursive: true});
    packageMcworld(world, join(output, FILES.bedrock));
    // A folder in the ZIP, as the saves of Java want it.
    cpSync(join(work, "java"), join(work, "zip", "silkport-unseen-looks"), {recursive: true});
    writeWorldZip(join(work, "zip"), join(output, FILES.java));
    writeFileSync(join(output, FILES.report), JSON.stringify(report, null, 2));
    const hash = (file: string) => createHash("sha256").update(readFileSync(join(output, file))).digest("hex");
    writeFileSync(join(output, FILES.questions), questions([FILES.bedrock, FILES.java].map(file => `- \`${file}\`（SHA-256 \`${hash(file)}\`）`).join("\n")));
    return report;
  } finally { rmSync(work, {recursive: true, force: true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [output] = process.argv.slice(2);
  if (!output) throw new Error("usage: node poc/unseen-looks/world.ts <new directory>");
  // The owner has agreed to the EULA for development (CLAUDE.md), as vitest.servers.config.ts says too.
  process.env.JE2BE_ACCEPT_MOJANG_EULA ??= "1";
  const release = await acquireServerTestLock();
  try { await buildWorld(resolve(output)); } finally { release(); }
  console.log(`${Object.values(FILES).map(file => join(resolve(output), file)).join("\n")}\n\n${readFileSync(join(output, FILES.questions), "utf8")}`);
}
