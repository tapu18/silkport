import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources } from "@je2be/bridge";
import { collectWarnings, convertWorld, fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";

// #2226: each half of a large chest keeps its own loot table. Java opens a twin of each chest, and the items of both halves
// must be the same after the conversion.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const y = -60, twinY = -50;
const item = (name: string, count: number) => ({type: "minecraft:item", name: `minecraft:${name}`, modifier: [{type: "minecraft:set_count", count}]});
const pool = (rolls: number, ...entries: object[]) => ({rolls, entries});
const lootTables = {
  // Fills every slot, so that the place of each stack is the same each time.
  "probe:full": {pools: [pool(27, item("iron_sword", 1))]},
  "probe:parts": {pools: [pool(1, item("redstone_torch", 6)), pool(1, item("quartz", 2))]},
  "probe:sherds": {pools: [pool(1, item("angler_pottery_sherd", 1)), pool(1, item("netherite_ingot", 7))]},
};
const clockwise = {north: [1, 0], east: [0, 1], south: [-1, 0], west: [0, -1]} as const;
type Facing = keyof typeof clockwise;
type Half = "left" | "right";
interface Case { name: string; block?: string; facing?: Facing; left?: string; right?: string }
const table = (id: string) => `{LootTable:"probe:${id}"}`;
const stone = `{Items:[{Slot:3b,id:"minecraft:stone",count:5}]}`;
const vanilla = `{LootTable:"minecraft:chests/simple_dungeon"}`;
const cases: Case[] = [
  {name: "left only", left: table("full")}, {name: "right only", right: table("full")},
  ...(Object.keys(clockwise) as Facing[]).map(facing => ({name: `both ${facing}`, facing, left: table("parts"), right: table("full")})),
  {name: "both, scattered", left: table("sherds"), right: table("parts")},
  {name: "trapped", block: "trapped_chest", left: table("sherds"), right: table("full")},
  {name: "copper", block: "waxed_copper_chest", left: table("full"), right: table("parts")},
  {name: "items left", left: stone, right: table("full")}, {name: "items right", left: table("parts"), right: stone},
  {name: "vanilla left", left: vanilla, right: table("full")}, {name: "vanilla right", left: table("full"), right: vanilla},
  {name: "vanilla both", left: vanilla, right: vanilla},
];
type Pos = [number, number, number];
/** The left half of a case. */
const place = (index: number): Pos => [2 + 4 * (index % 4), y, 2 + 4 * Math.floor(index / 4)];
/** Chests over the edges of chunks. Bedrock also loads some chunks around a ticking area, so one of these has only its left half loaded. */
const edges = [47, 63, 79, 95].map(x => ({name: `over the chunk edge at ${x}`, left: table("parts"), right: table("full"), at: [x, y, 4] as Pos}));
const all: (Case & {at: Pos})[] = [...cases.map((one, index) => ({...one, at: place(index)})), ...edges];
const halves = ({facing = "north", at: [x, y, z]}: {facing?: Facing; at: Pos}): Record<Half, Pos> => {
  const [dx, dz] = clockwise[facing];
  return {left: [x, y, z], right: [x + dx, y, z + dz]};
};
const vanillaHalves = all.flatMap((one, index) => (["left", "right"] as const).filter(half => one[half] === vanilla).map(half => index + half));
const vanillaCases = [...new Set(vanillaHalves.map(id => parseInt(id, 10)))];
type Slots = [number, string, number][];
type Found = Record<Half, Slots | string>;
const ids = (slots: Slots | string) => typeof slots === "string" ? slots : Object.fromEntries(slots.map(([, id]) => [id, slots.filter(slot => slot[1] === id).reduce((sum, slot) => sum + slot[2], 0)]));
/** Scattered stacks have other places each time: then only the sums of each kind. */
const comparable = (slots: Slots | string) => slots.length === 27 || slots.length === 1 ? slots : ids(slots);

it("gives each half of a large chest the loot of its own table", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-saved-large-chests-"));
  try {
    const datapack = {functions: {}, lootTables};
    const server = await startScenarioJava(datapack, undefined, JavaServer.startCarpet);
    const java: Record<string, Found> = {}, ways: Record<string, [string, string]> = {};
    try {
      await loadScenarioDatapack(server, datapack, []);
      await server.exec("forceload add 0 0 111 31");
      const put = async (one: Case, at: Pos) => {
        const both = halves({...one, at}), state = (half: Half) => `minecraft:${one.block ?? "chest"}[facing=${one.facing ?? "north"},type=${half}]`;
        // Without updates, so that the first half does not turn into a single chest.
        for (const half of ["left", "right"] as const) expect(await server.exec(`setblock ${both[half].join(" ")} ${state(half)}${one[half] ?? ""} strict`)).toContain("Changed the block");
        return both;
      };
      const read = async (at: Pos): Promise<Slots | string> => {
        const block = (await server.dump({blocks: {from: at}})).blocks![0]!, nbt = block.nbt as {LootTable?: string; Items?: {Slot: number; id: string; count: number}[]};
        return nbt.LootTable ?? (nbt.Items ?? []).map(({Slot, id, count}): Slots[number] => [Slot, id.replace("minecraft:", ""), count]).sort((a, b) => a[0] - b[0]);
      };
      await server.spawnFakePlayer("Opener", [0, twinY, 0]);
      await server.exec("gamemode creative Opener");
      const open = async ([x, y, z]: Pos) => {
        await server.moveFakePlayer("Opener", [x + 0.5, y + 1, z + 0.5]);
        await server.rightClickFakePlayer("Opener", [x + 0.5, y + 0.5, z + 0.5]);
        await server.waitGameTicks(3);
      };
      // What makes Java fill which half.
      const both = {name: "", left: table("parts"), right: table("full")}, way = async (name: string, act: (at: Record<Half, Pos>) => Promise<unknown>) => {
        const at = await put(both, [8, twinY, 8]);
        await act(at);
        ways[name] = [await read(at.left), await read(at.right)].map(slots => typeof slots === "string" ? "table" : "items") as [string, string];
        for (const half of Object.values(at)) await server.exec(`setblock ${half.join(" ")} air strict`);
        await server.exec("kill @e[type=item]");
      };
      await way("open left", ({left}) => open(left));
      await way("open right", ({right}) => open(right));
      await way("if items left", ({left}) => server.exec(`execute if items block ${left.join(" ")} container.* *`));
      await way("if items right", ({right}) => server.exec(`execute if items block ${right.join(" ")} container.* *`));
      for (const half of ["left", "right"] as const) await way(`hopper under ${half}`, async at => {
        const [x, y, z] = at[half];
        await server.exec(`setblock ${x} ${y - 1} ${z} hopper`);
        await server.waitGameTicks(4);
        await server.exec(`setblock ${x} ${y - 1} ${z} air`);
      });
      for (const one of all) {
        const twin = await put(one, [one.at[0], twinY, one.at[2]]);
        await open(twin.left);
        java[one.name] = {left: await read(twin.left), right: await read(twin.right)};
        for (const at of Object.values(twin)) await server.exec(`setblock ${at.join(" ")} air strict`);
        await put(one, one.at);
      }
      // The conversion keeps forced chunks, which would load both sides of the edge from the start.
      await server.exec("forceload remove all");
    } finally { await server.stop(); }
    // Opening the chest fills both halves. A command fills only the half it names, and a hopper the first one that has items.
    expect(ways).toEqual({
      "open left": ["items", "items"], "open right": ["items", "items"], "if items left": ["items", "table"], "if items right": ["table", "items"],
      "hopper under left": ["table", "items"], "hopper under right": ["table", "items"],
    });

    const converted = join(work, "converted");
    const report = convertWorld(server.worldDirectory, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    expect(collectWarnings(report).filter(({code}) => code === "ITEM_CONTAINER_LOOT_TABLE")).toEqual([]);

    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), `
import { ItemStack, system, world } from "@minecraft/server";
import * as main from "./main.js";
const dim = () => world.getDimension("overworld"), chests = ${JSON.stringify(all.map(one => halves(one)))};
const at = ([x, y, z]) => { try { return dim().getBlock({x, y, z}); } catch {} };
const box = pos => at(pos)?.getComponent("minecraft:inventory")?.container;
const list = c => c && Array.from({length: c.size}, (_, i) => [i, c.getItem(i)]).filter(([, s]) => s).map(([i, s]) => [i, s.typeId.slice(10), s.amount]);
// Broken into an empty world, the two halves of a structure copy are single chests with 27 slots each.
const split = ({left, right}) => {
 const low = [0, 1, 2].map(i => Math.min(left[i], right[i])), high = [0, 1, 2].map(i => Math.max(left[i], right[i]));
 const v = ([x, y, z]) => ({x, y, z}), to = [8, 100, 8];
 world.structureManager.delete("probe:copy");
 const copy = world.structureManager.createFromWorld("probe:copy", dim(), v(low), v(high), {includeEntities: false});
 world.structureManager.place(copy, dim(), v(to));
 const moved = pos => pos.map((n, i) => n - low[i] + to[i]), read = pos => { const c = box(moved(pos)); return c?.size === 27 ? list(c) : "size " + c?.size; };
 const result = {left: read(left), right: read(right)};
 for (const pos of [left, right]) { box(moved(pos))?.clearAll(); at(moved(pos)).setType("minecraft:air"); }
 return result;
};
system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
 if (!id.startsWith("probe:large")) return;
 try {
  const wanted = message === "all" ? chests : chests.slice(0, ${cases.length});
  for (let i = 0; i < 400 && !(main.session && wanted.every(({left, right}) => at(left) && at(right))); i++) await system.waitTicks(1);
  await system.waitTicks(5);
  const drained = {}, found = wanted.map(split);
  if (message === "all") for (const i of ${JSON.stringify(vanillaCases)}) for (const half of ["left", "right"]) {
   if (!${JSON.stringify(vanillaHalves)}.includes(i + half)) continue;
   const below = chests[i][half].map((n, axis) => axis === 1 ? n - 1 : n);
   at(below).setType("minecraft:hopper");
   await system.waitTicks(12);
   drained[i + half] = {whole: list(box(chests[i].left)), hopper: list(box(below))};
   box(below).clearAll(); at(below).setType("minecraft:stone");
  }
  const result = {found, edges: chests.slice(${cases.length}).map(({left, right}) => ({left: !!at(left), right: !!at(right), size: box(left)?.size, items: list(box(left))})), drained};
  if (id === "probe:large_clear") for (const {left} of chests) box(left).clearAll();
  console.warn("LARGE_RESULT "+message+" "+JSON.stringify(result));
 } catch (e) { console.warn("LARGE_ERROR "+e+e.stack); }
});
`);
    let bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      const result = async (event: string, message: string) => {
        bds.console(`scriptevent ${event} ${message}`);
        const line = await bds.waitForLog(l => l.includes(`LARGE_RESULT ${message} `) || l.includes("LARGE_ERROR"), 90_000, event + message);
        expect(line).not.toContain("LARGE_ERROR");
        return JSON.parse(line.split(`LARGE_RESULT ${message} `)[1]!) as {found: Found[]; edges: {left: boolean; right: boolean; size?: number; items?: Slots}[]; drained: Record<string, {whole: Slots; hopper: Slots}>};
      };
      await bds.exec("tickingarea add 0 0 0 31 0 31 large_probe");
      const first = await result("probe:large", "near");
      // With only one half loaded, Bedrock shows 54 slots or 27. In the 54 the halves are filled together or not yet, in the 27 only its own.
      const partly = first.edges.filter(({left, right}) => left && !right), parts = {redstone_torch: 6, quartz: 2};
      console.log(`half loaded: ${partly.map(({size, items}) => `${size} slots, ${items!.length} stacks`).join()}`);
      for (const {size, items} of partly) expect([{}, size === 27 ? parts : {...parts, iron_sword: 27}]).toContainEqual(ids(items!));
      await bds.exec("tickingarea add 48 0 0 111 0 15 large_edge");
      const second = await result("probe:large_clear", "all");
      for (const [index, {name}] of all.entries()) for (const half of ["left", "right"] as const) if (all[index]![half] !== vanilla) {
        expect.soft(comparable(second.found[index]![half]), `${name}: ${half}`).toEqual(comparable(java[name]![half]));
      }
      // Bedrock rolls its own table for the other half, and both keep their items. The hopper below took some.
      expect(Object.keys(second.drained).sort()).toEqual([...vanillaHalves].sort());
      for (const [id, {whole, hopper}] of Object.entries(second.drained)) {
        const index = parseInt(id, 10), isLeft = id.endsWith("left"), stacks = [...whole, ...hopper];
        // The right half is the first one in Java, and after the conversion.
        expect(whole.some(([slot]) => (slot >= 27) === isLeft), id).toBe(true);
        expect(stacks.filter(([, item]) => item === "iron_sword"), id).toHaveLength(all[index]!.name === "vanilla both" ? 0 : 27);
      }
      bds = await bds.restart();
      // Filled once: what the player took does not come back.
      expect((await result("probe:large", "all")).found).toEqual(all.map(() => ({left: [], right: []})));
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
