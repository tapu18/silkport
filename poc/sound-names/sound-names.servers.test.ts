// #2082: a server gives the same answer for the name of a sound that does not exist, so it cannot check the mapping.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import type { MappingTables } from "@je2be/core";
import { javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { BedrockServer } from "@je2be/bridge";
import { repoRoot } from "../../packages/bridge/src/paths.ts";
import { jsonLines } from "../../packages/bridge/src/poc-kit.ts";
import { rewriteResources } from "../../packages/bridge/src/rewrite-resources.ts";
import { buildConvertedWorld } from "../../packages/bridge/src/scenario/run.ts";
import { withSimulatedPlayer } from "../../packages/bridge/src/simulated-player.ts";

const here = dirname(fileURLToPath(import.meta.url));
const MISSING = "je2be.no_such_sound";
type Row = { kind: "registry"; count: number } | ({ kind: "play"; name: string } & Record<string, unknown>);

it("answers the same for every mapped sound and for one that does not exist", async () => {
  const mappings = JSON.parse(readFileSync((await rewriteResources()).mappingsJson, "utf8")) as MappingTables;
  const names = [...new Set(Object.values(mappings.sounds!))];
  expect(names).not.toContain(MISSING);
  const pack = mkdtempSync(join(tmpdir(), "je2be-sounds-"));
  try {
    cpSync(join(here, "pack"), pack, { recursive: true });
    await build({
      entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm",
      external: ["@minecraft/server", "@minecraft/server-gametest"], define: { NAMES: JSON.stringify([...names, MISSING]) },
    });
    const bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true });
    try {
      const from = bds.log.length;
      bds.console("scriptevent probe:sounds");
      await bds.waitForLog(line => line.includes("SOUND_DONE") || line.includes("SOUND_ERROR"), 30_000, "sound probe");
      const rows = jsonLines<Row>(bds.log, "SOUND_ROW", from);
      const answers = new Map<string, string[]>();
      for (const row of rows) {
        if (row.kind !== "play") continue;
        const { kind: _, name, ...answer } = row, key = JSON.stringify(answer);
        answers.set(key, [...(answers.get(key) ?? []), name]);
      }
      const results = {
        registry: rows.find(row => row.kind === "registry"),
        answers: [...answers].map(([answer, { length }]) => ({ answer: JSON.parse(answer) as unknown, names: length })),
        missing: rows.find(row => row.kind === "play" && row.name === MISSING),
        problems: bds.log.slice(from).filter(line => /SOUND_ERROR|\b(?:WARN|ERROR)\]/.test(line)),
      };
      if (process.env.JE2BE_RECORD) writeFileSync(join(here, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
      expect(results).toEqual(JSON.parse(readFileSync(join(here, "results.json"), "utf8")));
      expect(results.answers.map(answer => answer.names)).toEqual([names.length + 1]);
    } finally { await bds.stop(); }
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 90_000);

it("answers the same when the runtime of a converted world plays a sound that does not exist", async () => {
  const { java } = JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as { java: { version: string } };
  await setupJavaGrammar(javaGrammarSources().find(({ version }) => version === java.version)!);
  const plays = (name: string, sound: string, target = "@s") => ["result", "success"].map(kind =>
    `execute as @a at @s store ${kind} score #${name} ${kind} run playsound minecraft:${sound} master ${target}`);
  const converted = await buildConvertedWorld({
    id: "test/sound-names", description: "sound names", setup: ["scoreboard objectives add result dummy", "scoreboard objectives add success dummy"], actions: [], observe: {},
    datapack: {
      functions: { "sound:tick": [...plays("known", "entity.cow.ambient"), ...plays("missing", "entity.pig.ambient"), ...plays("nobody", "entity.cow.ambient", "@a[name=Nobody]")] },
      functionTags: { "minecraft:tick": { values: ["sound:tick"] } },
    },
  }, []);
  try {
    // The converter never writes an unknown name, so put it in place of the pig's sound in the converted pack.
    const packs = join(converted.world, "behavior_packs");
    let replaced = 0;
    for (const entry of readdirSync(packs, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:js|json)$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name), text = readFileSync(file, "utf8");
      if (!text.includes("mob.pig.say")) continue;
      writeFileSync(file, text.replaceAll("mob.pig.say", MISSING));
      replaced++;
    }
    expect(replaced).toBeGreaterThan(0);
    await withSimulatedPlayer("Listener", async bds => {
      await bds.waitTicks(20);
      for (const [name, value] of [["known", 1], ["missing", 1], ["nobody", 0]] as const) for (const objective of ["result", "success"]) {
        expect((await bds.exec(`scoreboard players test #${name} ${objective} ${value} ${value}`)).result?.successCount, `${name} ${objective}`).toBe(1);
      }
      expect(bds.log.filter(line => line.includes(MISSING))).toEqual([]);
    }, converted.world);
  } finally { rmSync(converted.work, { recursive: true, force: true }); }
}, 180_000);
