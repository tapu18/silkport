import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BedrockServer, paths } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";
import { CommandParser, toCommandIR } from "@je2be/core";
import { expect, it } from "vitest";
import { jsonLines, waitForLog } from "../../bridge/src/poc-kit.ts";

// Bedrock's ticking areas behind `forceload` (#684): names within a tick, the limit of 10, and the areas that the pack makes
// with Script API for the chunks saved in Java (#652).
it("keeps moved areas loaded, splits large ones, and shares nothing with the areas of the pack", async () => {
  const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")), {textFormat: "snbt"});
  const parse = (source: string) => {
    const parsed = parser.parse(source);
    if (!parsed.ok) throw Error(`${source}: ${parsed.error.message}`);
    return toCommandIR(source, parsed.nodes);
  };
  const lines = Object.fromEntries(["forceload add ~ ~", "forceload remove ~ ~", "forceload remove all", "forceload add ~ ~ ~255 ~255", "forceload remove ~ ~ ~255 ~255"].map(line => [line, parse(line)]));
  const root = mkdtempSync(join(tmpdir(), "je2be-forced-areas-"));
  try {
    writeInitPack(root);
    const pack = join(root, "behavior_packs", "je2be_init"), main = join(pack, "scripts", "main.js");
    renameSync(main, join(pack, "scripts", "runtime.js"));
    writeFileSync(main, `
import { system, world } from "@minecraft/server";
import { RuntimeSession } from "./runtime.js";
const lines = JSON.parse(${JSON.stringify(JSON.stringify(lines))});
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "je2be:forced_areas") return;
  const out = {};
  try {
    const overworld = world.getDimension("overworld"), manager = world.tickingAreaManager;
    const runtime = new RuntimeSession(undefined, undefined, {rewriteNative: true});
    const run = (line, x) => {
      const {core} = runtime.execute(lines[line], {position: [x + 0.5, 0, 0.5], dimension: "minecraft:overworld", rotation: [0, 0], anchor: "feet"});
      return core.success ? core.result : "failed";
    };
    const loaded = x => overworld.isChunkLoaded({x, y: 0, z: 0});
    const bedrock = command => overworld.runCommand(command).successCount;
    const until = async test => { for (let i = 0; i < 200 && !test(); i++) await system.waitTicks(1); return test(); };

    // Bedrock's own behavior, which the runtime works around.
    bedrock("tickingarea add 1600 0 0 1615 0 15 plain");
    await until(() => loaded(1600));
    out.bedrock = ["remove plain", "remove plain", "add 1600 0 0 1615 0 15 plain"].map(command => bedrock("tickingarea " + command));
    out.bedrockLost = await until(() => !loaded(1600));

    run("forceload add ~ ~", 3200);
    out.loaded = await until(() => loaded(3200));
    out.moves = [];
    out.kept = true;
    for (let i = 0; i < 6; i++) {
      out.moves.push([run(i % 2 ? "forceload remove ~ ~" : "forceload remove all", 3200), run("forceload add ~ ~", 3200), run("forceload add ~ ~", 3200)]);
      out.kept &&= loaded(3200);
      await system.waitTicks(1);
      out.kept &&= loaded(3200);
    }
    out.removed = [run("forceload remove ~ ~", 3200), run("forceload remove ~ ~", 3200)];
    out.unloaded = await until(() => !loaded(3200));

    // Twelve areas of the pack do not use up the limit of the commands.
    for (let i = 0; i < 12; i++) await manager.createTickingArea("pack" + i, {dimension: overworld, from: {x: 20000 + i * 160, y: 0, z: 0}, to: {x: 20000 + i * 160, y: 0, z: 0}});
    out.large = [run("forceload add ~ ~ ~255 ~255", 6400), run("forceload add ~ ~ ~255 ~255", 6400)];
    out.single = Array.from({length: 6}, (_, i) => run("forceload add ~ ~", 8000 + i * 160));
    // One area is left, and holds one of the three parts.
    out.partial = [run("forceload add ~ ~ ~255 ~255", 9600), run("forceload add ~ ~", 12800)];
    out.largeLoaded = await until(() => loaded(6400) && loaded(6400 + 255));
    out.largeRemoved = [run("forceload remove ~ ~ ~255 ~255", 6400), run("forceload remove ~ ~ ~255 ~255", 6400)];
    out.cleared = run("forceload remove all", 0);
    await system.waitTicks(5);
    out.pack = [manager.getAllTickingAreas().length, loaded(20000)];

    // Cutting chunks out of an area of the pack (#1960), as \`saved-forceload.ts\` does: 40000 to 40096 loses its third and fourth chunk.
    const strip = (from, to) => ({dimension: overworld, from: {x: from, y: 0, z: 0}, to: {x: to, y: 0, z: 0}});
    const chunks = [0, 16, 32, 48, 64, 80, 96].map(x => 40000 + x), kept = chunks.filter((_, i) => i !== 2 && i !== 3);
    await manager.createTickingArea("whole", strip(40000, 40096));
    const stands = kept.map(x => overworld.spawnEntity("minecraft:armor_stand", {x: x + 8, y: 0, z: 8}).id);
    await system.waitTicks(5);
    const before = manager.chunkCount;
    manager.removeTickingArea("whole");
    out.freed = before - manager.chunkCount;
    const remade = Promise.all([manager.createTickingArea("west", strip(40000, 40016)), manager.createTickingArea("east", strip(40064, 40096))]);
    // One that is removed again before it has loaded.
    manager.createTickingArea("pending", strip(41600, 41616)).catch(() => {});
    manager.removeTickingArea("pending");
    out.cutKept = true;
    for (let i = 0; i < 40; i++) { out.cutKept &&= kept.every(loaded) && stands.every(id => world.getEntity(id)); await system.waitTicks(1); }
    await remade;
    out.cut = [loaded(40032), loaded(40048), manager.getAllTickingAreas().length];
  } catch (error) { out.error = String(error) + error.stack; }
  console.warn("FORCED_AREAS " + JSON.stringify(out));
});
`);
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: false});
    try {
      bds.console("scriptevent je2be:forced_areas");
      await waitForLog(bds.log, line => line.includes("FORCED_AREAS "), 60_000).catch(() => { throw Error(bds.log.join("\n")); });
      const [result] = jsonLines(bds.log, "FORCED_AREAS");
      expect(result).toEqual({
        bedrock: [1, 1, 0], bedrockLost: true,
        loaded: true, kept: true, moves: Array.from({length: 6}, (_, i) => [i % 2, 1, "failed"]),
        removed: [1, "failed"], unloaded: true,
        large: [256, "failed"], single: [1, 1, 1, 1, 1, 1], partial: [96, "failed"], largeLoaded: true,
        largeRemoved: [256, "failed"], cleared: 0, pack: [12, true],
        freed: 7, cutKept: true, cut: [false, false, 14],
      });
    } finally { await bds.stop(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
});
