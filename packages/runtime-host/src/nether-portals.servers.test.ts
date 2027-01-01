// #2063: `allow_entering_nether_using_portals = false`. Java does not let the portal take the player; on Bedrock the runtime puts them back.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { CommandParser, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { BedrockServer, JavaServer, jsonLines, paths } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";

const rule = "allow_entering_nether_using_portals";

it("keeps a player out of the Nether on Java, but not away from a command", async () => {
  const java = await JavaServer.startCarpet({forceload: [0, 0, 31, 31]});
  try {
    const run = (command: string) => java.exec(command);
    const dimension = async () => /"([\w:]+)"/.exec(await run("data get entity Probe Dimension"))?.[1];
    await run(`gamerule ${rule} false`);
    await run("fill 8 -60 8 12 -55 8 obsidian");
    await run("fill 9 -59 8 11 -56 8 nether_portal[axis=x]");
    await java.spawnFakePlayer("Probe", [20.5, -60, 20.5]);
    for (const [mode, ticks] of [["survival", 120], ["creative", 20]] as const) {
      await run(`gamemode ${mode} Probe`);
      await run("tp Probe 10.5 -59 8.5");
      await java.waitGameTicks(ticks);
      expect(await dimension(), mode).toBe("minecraft:overworld");
    }
    await run("gamemode survival Probe");
    await run("execute in minecraft:the_nether run tp Probe 1 70 1");
    await java.waitGameTicks(5);
    expect(await dimension()).toBe("minecraft:the_nether");
    await run("execute in minecraft:overworld run tp Probe 20.5 -60 20.5");
    // A portal does not take a player again for a while after a change of the dimension.
    await java.waitGameTicks(20);
    await run(`gamerule ${rule} true`);
    await run("tp Probe 10.5 -59 8.5");
    await expect.poll(dimension, {timeout: 30_000}).toBe("minecraft:the_nether");
  } finally { await java.stop(); }
}, 120_000);

const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const ir = (line: string) => { const parsed = parser.parse(line); if (!parsed.ok) throw Error(parsed.error.message); return toCommandIR(line, parsed.nodes); };
const lines = {
  query: `gamerule ${rule}`, open: `gamerule ${rule} true`, close: `gamerule ${rule} false`,
  nether: "execute in minecraft:the_nether run tp @a 1 70 1", home: "execute in minecraft:overworld run tp @a 20.5 -60 20.5",
};
const probe = `
import {GameMode, system, world} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
import {session} from "./main.js";
const lines = JSON.parse(${JSON.stringify(JSON.stringify(Object.fromEntries(Object.entries(lines).map(([name, line]) => [name, ir(line)])), (_, value) => value instanceof Map ? {map: [...value]} : value))}, (_, value) => Array.isArray(value?.map) ? new Map(value.map) : value);
const run = name => { const {core} = session.execute(lines[name]); return core?.success ? core.result : core?.error ?? "not executed"; };
const out = (kind, row) => console.warn("NETHER_TEST " + JSON.stringify({kind, ...row}));
const portal = {x: 10.5, y: -59, z: 8.5}, outside = {x: 20.5, y: -60, z: 20.5};
const overworld = () => world.getDimension("overworld");
let player, away = 0;
// Registered before the runtime's own interval, so it sees the player before the runtime puts them back.
system.runInterval(() => { if (player?.isValid && player.dimension.id === "minecraft:nether") away++; }, 1);
/** Where the player ends, and the ticks that began in the Nether. */
async function stand(ticks) {
  away = 0;
  await system.waitTicks(ticks);
  const {x, y, z} = player.location, at = [x, y, z].map(value => Math.round(value * 10) / 10);
  return {end: player.dimension.id, at, away};
}
const enter = async ticks => { player.teleport(outside, {dimension: overworld()}); await system.waitTicks(20); player.teleport(portal, {dimension: overworld()}); return stand(ticks); };
const steps = {
  async first() {
    const o = overworld();
    o.runCommand("fill 8 -60 8 12 -55 8 obsidian");
    o.runCommand('fill 9 -59 8 11 -56 8 portal ["portal_axis"="x"]');
    player = spawnSimulatedPlayer({...outside, dimension: o}, "Probe", GameMode.Survival);
    await system.waitTicks(20);
    out("saved value", {value: run("query")});
    out("survival", await enter(200));
    out("survival again", await enter(120));
    // By now the player has stood in the portal long enough for it to have moved them.
    const sent = run("nether");
    out("command", {sent, ...await stand(40)});
    run("home");
    player.setGameMode(GameMode.Creative);
    out("creative", await enter(60));
    player.setGameMode(GameMode.Survival);
    out("opened", {set: run("open"), value: run("query")});
    out("open", await enter(120));
    run("home");
    await system.waitTicks(20);
    out("closed", {set: run("close"), value: run("query")});
    out("survival closed", await enter(120));
    out("reopened", {set: run("open")});
    await system.waitTicks(5);
  },
  async second() { out("restarted", {value: run("query")}); },
};
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "test:nether") return;
  (async () => { while (!session) await system.waitTicks(1); await steps[message](); out("done", {}); })().catch(error => out("error", {error: String(error) + error.stack}));
});`;

it("returns a player whom a portal took to the Nether on Bedrock while the rule is false", async () => {
  const dir = mkdtempSync(join(paths.servers, "nether-portals-"));
  let bds: BedrockServer | undefined;
  try {
    writeInitPack(dir, {netherPortalsClosed: true});
    const pack = join(dir, "behavior_packs/je2be_init"), manifestPath = join(pack, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {modules: {type: string; entry?: string}[]; dependencies: object[]};
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find(module => module.type === "script")!.entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), probe);
    const measure = async (server: BedrockServer, step: string) => {
      const from = server.log.length;
      server.console(`scriptevent test:nether ${step}`);
      await server.waitForLog(line => server.log.indexOf(line, from) >= from && /NETHER_TEST .*"kind":"(?:done|error)"/.test(line), 120_000, step);
      return jsonLines<Record<string, unknown>>(server.log, "NETHER_TEST", from);
    };
    bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true, tickingArea: [0, 0, 31, 31]});
    const rows = await measure(bds, "first");
    bds = await bds.restart();
    rows.push(...await measure(bds, "second"));
    console.log(rows.map(row => JSON.stringify(row)).join("\n"));
    expect(rows.filter(row => row.kind === "error")).toEqual([]);
    const seen = Object.fromEntries(rows.map(({kind, ...row}) => [kind as string, row]));
    expect(seen["saved value"]).toEqual({value: 0});
    // The portal did take the player, and the next tick put them back.
    for (const kind of ["survival", "survival again", "creative", "survival closed"]) expect(seen[kind], kind).toEqual({end: "minecraft:overworld", at: [10.5, -59, 8.5], away: 1});
    expect(seen.command).toMatchObject({sent: 1, end: "minecraft:nether"});
    expect(seen.opened).toEqual({set: 1, value: 1});
    expect(seen.open).toMatchObject({end: "minecraft:nether"});
    expect(seen.closed).toEqual({set: 0, value: 0});
    expect(seen.restarted).toEqual({value: 1});
  } finally {
    await bds?.stop();
    rmSync(dir, {recursive: true, force: true});
  }
}, 240_000);
