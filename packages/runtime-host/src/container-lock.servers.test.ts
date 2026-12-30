import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths, rewriteResources } from "@je2be/bridge";
import { convertWorld, collectWarnings, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../bridge/src/scenario/java-version.ts";

// #1031: saved locks and locks changed by functions decide which held item opens a converted container. Java's side of the
// same clicks is in poc/container-lock/results.java.json. GameTest raises no event for an empty hand; container-locks.test.ts covers it.
const java = JSON.parse(readFileSync(new URL("../../../poc/container-lock/results.java.json", import.meta.url), "utf8")) as {
  keys: Record<string, Record<string, boolean>>; double: Record<string, Record<"stick" | "key", boolean[]>>;
};
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const y = -60, z = 12;
const at = {items: 4, name: 8, unsupported: 12, left: 16, right: 17, runtime: 22, count: 26};
const barrier = '{items:"minecraft:barrier"}';
const datapack = {functions: {
  "probe:lock": [`data modify block ${at.runtime} ${y} ${z} lock set value ${barrier}`],
  "probe:unlock": [`data remove block ${at.runtime} ${y} ${z} lock`],
  "probe:unlock_saved": [`data remove block ${at.name} ${y} ${z} lock`],
  "probe:rebuild": [`setblock ${at.count} ${y} ${z} air`, `setblock ${at.count} ${y} ${z} barrel`],
}};

/** Adds `opens`, `run` and the functions `first` and `second` of `body` to the pack. `probe:run1` and `probe:run2` call them. */
function addProbe(converted: string, far: number, body: string): void {
  const pack = join(converted, "behavior_packs/je2be_init");
  const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
  manifest.modules[0].entry = "scripts/probe.js";
  writeFileSync(manifestPath, JSON.stringify(manifest));
  writeFileSync(join(pack, "scripts/probe.js"), `
import { Direction, GameMode, ItemStack, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
/** The click went through to the block: a cancelled one raises no after event. */
const opened = [];
world.afterEvents.playerInteractWithBlock.subscribe(e => opened.push(e.block.x));
const call = id => ({source:"function "+id,context:[],command:{name:"function",nodes:[{kind:"argument",name:"name",parser:"minecraft:function",start:9,end:9+id.length,value:{kind:"resource",id,tag:false}}]}});
const run = id => { const r = main.session.execute(call(id)); if (r.status !== "executed" || !r.core.success && r.core.error !== "no result") throw Error(id+" "+JSON.stringify(r)); };
const dim = () => world.getDimension("overworld");
let who;
/** The id can be a stack. */
async function opens(x, id, {amount = 1, name, sneak = false} = {}) {
 who?.remove();
 await system.waitTicks(2);
 const near = {x: x + 0.5, y: ${y}, z: ${z} - 1.5};
 who = spawnSimulatedPlayer({...near, dimension: dim()}, "LockBob", GameMode.Survival);
 await system.waitTicks(5);
 who.teleport(near, {facingLocation: {x: x + 0.5, y: ${y} + 0.5, z: ${z} + 0.5}});
 const stack = typeof id === "string" ? new ItemStack(id, amount) : id;
 if (name) stack.nameTag = name;
 who.selectedSlotIndex = 0;
 who.getComponent("minecraft:inventory").container.setItem(0, stack);
 who.isSneaking = sneak;
 await system.waitTicks(5);
 opened.length = 0;
 who.useItemInSlotOnBlock(0, {x, y: ${y}, z: ${z}}, Direction.North, {x: 0.5, y: 0.5, z: 0.5});
 await system.waitTicks(3);
 return opened.includes(x);
}
${body}
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (!id.startsWith("probe:run")) return;
 try {
  for (let i = 0; i < 400 && !(main.session && dim().getBlock({x: ${far}, y: ${y}, z: ${z}})); i++) await system.waitTicks(1);
  console.warn("LOCK_RESULT "+JSON.stringify(await (id === "probe:run1" ? first : second)()));
 } catch (e) { console.warn("LOCK_ERROR "+e+e.stack); }
});
`);
}
/** Runs one of the functions in the server and gives what it returned. */
async function ask(bds: BedrockServer, event: string): Promise<Record<string, unknown>> {
  bds.console(`scriptevent ${event} run`);
  const line = await bds.waitForLog(l => /LOCK_(RESULT|ERROR)/.test(l), 90_000, event);
  expect(line).not.toContain("LOCK_ERROR");
  return JSON.parse(line.split("LOCK_RESULT ")[1]!) as Record<string, unknown>;
}

it("opens locked containers of a converted world only with the key", async () => {
  // Without it the converter leaves out the functions. Which other tests run before this one differs in CI.
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-container-lock-"));
  try {
    const server = await startScenarioJava(datapack);
    try {
      for (const command of [
        `setblock ${at.items} ${y} ${z} barrel{lock:${barrier}}`,
        `setblock ${at.name} ${y} ${z} barrel{lock:{components:{custom_name:"x"}}}`,
        `setblock ${at.unsupported} ${y} ${z} barrel{lock:{components:{unbreakable:{}}}}`,
        `setblock ${at.left} ${y} ${z} chest[facing=north,type=left]{lock:${barrier}}`,
        `setblock ${at.right} ${y} ${z} chest[facing=north,type=right]`,
        `setblock ${at.runtime} ${y} ${z} barrel`,
        `setblock ${at.count} ${y} ${z} barrel{lock:{count:2}}`,
      ]) expect(await server.exec(command)).toContain("Changed the block");
      await loadScenarioDatapack(server, datapack, []);
    } finally { await server.stop(); }
    const converted = join(work, "converted");
    const report = convertWorld(server.worldDirectory, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(report.commands?.containerLocks).toEqual([
      {dimension: "minecraft:overworld", pos: [at.unsupported, y, z], container: "minecraft:barrel", reason: "lock condition: unsupported component minecraft:unbreakable"},
    ]);
    expect(collectWarnings(report).filter(w => w.code === "ITEM_CONTAINER_LOCK_UNSUPPORTED")).toHaveLength(1);

    addProbe(converted, at.count, `
const at = ${JSON.stringify(at)}, barrier = "minecraft:barrier", stick = "minecraft:stick";
const first = async () => {
 const r = {};
 r.items = [await opens(at.items, stick), await opens(at.items, barrier)];
 r.name = [await opens(at.name, stick), await opens(at.name, stick, {name: "x"})];
 r.count = [await opens(at.count, "minecraft:stone"), await opens(at.count, "minecraft:stone", {amount: 2}), await opens(at.count, "minecraft:stone", {amount: 3})];
 r.unsupported = await opens(at.unsupported, stick);
 r.size = dim().getBlock({x: at.left, y: ${y}, z: ${z}}).getComponent("minecraft:inventory").container.size;
 r.double = [await opens(at.left, stick), await opens(at.left, barrier), await opens(at.right, stick), await opens(at.right, barrier)];
 r.sneak = await opens(at.items, "minecraft:stone", {sneak: true});
 r.runtime = [await opens(at.runtime, stick)];
 run("probe:lock"); r.runtime.push(await opens(at.runtime, stick), await opens(at.runtime, barrier));
 run("probe:unlock"); r.runtime.push(await opens(at.runtime, stick));
 run("probe:lock"); run("probe:unlock_saved");
 r.unlockedSaved = await opens(at.name, stick);
 run("probe:rebuild"); r.rebuilt = await opens(at.count, stick);
 // Outside the runtime, as a command block that stays in Bedrock would.
 dim().runCommand("setblock "+at.left+" ${y} ${z} air");
 await system.waitTicks(5);
 dim().runCommand("setblock "+at.left+" ${y} ${z} barrel");
 r.replaced = await opens(at.left, stick);
 return r;
};
const second = async () => ({runtime: [await opens(at.runtime, stick), await opens(at.runtime, barrier)], items: await opens(at.items, stick), unlockedSaved: await opens(at.name, stick), rebuilt: await opens(at.count, stick), replaced: await opens(at.left, stick)});
`);
    let bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 31 0 31 lock_probe");
      const name = java.keys['{components:{custom_name:"x"}}']!, count = java.keys["{count:2}"]!;
      const half = (clicked: number, held: "stick" | "key") => java.double[`locked 8, clicked ${clicked}`]![held][0];
      expect(await ask(bds, "probe:run1")).toEqual({
        items: [false, true],
        name: [name.stick, name["stick[custom_name=x]"]],
        count: [count.stone, count["stone 2"], count["stone 3"]],
        unsupported: true,
        size: 54,
        double: [half(8, "stick"), half(8, "key"), half(9, "stick"), half(9, "key")],
        // Not cancelled. A simulated player then places no block; the client test of #1006 saw it placed.
        sneak: true,
        runtime: [true, false, true, true],
        unlockedSaved: true, rebuilt: true, replaced: true,
      });
      bds = await bds.restart();
      expect(await ask(bds, "probe:run2")).toEqual({runtime: [false, true], items: false, unlockedSaved: true, rebuilt: true, replaced: true});
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);

// #1089: `Lock` of Java 1.21.1 and earlier. The clicks on Java are in poc/container-lock/results.java.1.21.1.json.
it("opens the containers of a 1.21.1 world with an item of the name in Lock", async () => {
  const old = JSON.parse(readFileSync(new URL("../../../poc/container-lock/results.java.1.21.1.json", import.meta.url), "utf8")) as {opens: Record<string, Record<string, boolean>>; double: Record<string, boolean[]>};
  const names = ["(no name)", '"x"', '{"text":"x","color":"red"}', '{"text":"","extra":[{"text":"x","bold":true}]}', '"X"', '"x "', "(item_name)"];
  const places = {keys: 2, saved: 4, furnace: 8, left: 12, right: 13, written: 17, placed: 21, far: 25};
  const pack = {functions: {
    "probe:write": [`data modify block ${places.written} ${y} ${z} Lock set value "x"`, `setblock ${places.placed} ${y} ${z} barrel{Lock:"x"}`],
    "probe:remove": [`data remove block ${places.written} ${y} ${z} Lock`, `data merge block ${places.saved} ${y} ${z} {Lock:""}`],
  }};
  const version = await scenarioJavaVersion({version: "1.21.1"}), work = mkdtempSync(join(tmpdir(), "je2be-container-lock-name-"));
  try {
    const server = await startScenarioJava(pack, version);
    try {
      const keys = names.map((name, slot) => `{Slot:${slot}b,id:"minecraft:stick",count:1${name === "(no name)" ? "" : `,components:{"minecraft:${name === "(item_name)" ? "item_name" : "custom_name"}":'${name === "(item_name)" ? '"x"' : name}'}`}}`);
      for (const command of [
        `setblock ${places.keys} ${y} ${z} barrel{Items:[${keys.join()}]}`,
        `setblock ${places.saved} ${y} ${z} barrel{Lock:"x"}`,
        `setblock ${places.furnace} ${y} ${z} blast_furnace{Lock:"x"}`,
        `setblock ${places.left} ${y} ${z} chest[facing=north,type=left]{Lock:"x"}`,
        `setblock ${places.right} ${y} ${z} chest[facing=north,type=right]`,
        `setblock ${places.written} ${y} ${z} barrel`,
        `setblock ${places.far} ${y} ${z} barrel`,
      ]) expect(await server.exec(command)).toContain("Changed the block");
      await loadScenarioDatapack(server, pack, [], version);
      await server.dump({});
    } finally { await server.stop(); }
    const converted = join(work, "converted");
    const report = convertWorld(server.worldDirectory, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(report.commands?.containerLocks).toBeUndefined();
    expect(report.datapacks?.diagnostics ?? []).toEqual([]);
    addProbe(converted, places.far, `
const at = ${JSON.stringify(places)};
const key = slot => dim().getBlock({x: at.keys, y: ${y}, z: ${z}}).getComponent("minecraft:inventory").container.getItem(slot);
const first = async () => {
 const r = {saved: []};
 for (let slot = 0; slot < ${names.length}; slot++) r.saved.push(await opens(at.saved, key(slot)));
 r.furnace = [await opens(at.furnace, key(0)), await opens(at.furnace, key(1))];
 r.double = [await opens(at.left, key(0)), await opens(at.left, key(1)), await opens(at.right, key(0)), await opens(at.right, key(1))];
 r.written = [await opens(at.written, key(0))];
 run("probe:write");
 r.written.push(await opens(at.written, key(0)), await opens(at.written, key(1)));
 r.placed = [await opens(at.placed, key(0)), await opens(at.placed, key(1))];
 run("probe:remove");
 r.removed = [await opens(at.written, key(0)), await opens(at.saved, key(0))];
 return r;
};
const second = async () => ({placed: [await opens(at.placed, key(0)), await opens(at.placed, key(1))], removed: [await opens(at.written, key(0)), await opens(at.saved, key(0))], furnace: await opens(at.furnace, key(0))});
`);
    let bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 31 0 31 lock_probe");
      const half = (clicked: number, name: string) => old.double[`locked 8, clicked ${clicked}, ${name}`]![0];
      expect(await ask(bds, "probe:run1")).toEqual({
        saved: names.map(name => old.opens.x![name]),
        furnace: [false, true],
        double: [half(8, "(no name)"), half(8, '"x"'), half(9, "(no name)"), half(9, '"x"')],
        written: [true, false, true], placed: [false, true], removed: [true, true],
      });
      bds = await bds.restart();
      expect(await ask(bds, "probe:run2")).toEqual({placed: [false, true], removed: [true, true], furnace: false});
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
