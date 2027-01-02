import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources, waitBedrockTicks } from "@je2be/bridge";
import { convertWorld, INIT_LOG_MARK } from "@je2be/converter";
import { readSnbtCompound, StringReader, writeNbt } from "@je2be/core";

// #2196: what falls out of containers when a LOAD structure block places a template over them. Java drops the contents only where
// the template has a block without NBT. The loot is random, so only whether anything fell is compared. Beta APIs stay off.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const chest = (type: string) => `{Name:"minecraft:chest",Properties:{facing:"north",type:"${type}",waterlogged:"false"}}`;
const barrel = '{Name:"minecraft:barrel",Properties:{facing:"up",open:"false"}}', loot = 'LootTable:"minecraft:chests/simple_dungeon"';
const items = 'Items:[{Slot:3b,id:"minecraft:apple",count:2}]';
type Point = [number, number, number];
type Cell = [pos: number | Point, state: string, nbt?: string];
type Spots = Record<string, Point>;
/** Where the containers of a room are. The halves of the large chest count as one. */
const spots: Spots = {single: [0, 0, 0], large: [2, 0, 0], barrel: [5, 0, 0], filled: [7, 0, 0], filledBarrel: [9, 0, 0]};
const xs = [0, 2, 3, 5, 7, 9];
const all = (state: string, nbt?: string): Cell[] => xs.map(x => [x, state, nbt]);
/** The other blocks that Bedrock gives a loot table. */
const kinds: [name: string, states: string, id: string][] = [
  ["trapped_chest", 'facing:"north",type:"single",waterlogged:"false"', "trapped_chest"], ["hopper", 'enabled:"true",facing:"down"', "hopper"], ["dispenser", 'facing:"up",triggered:"false"', "dispenser"],
  ["dropper", 'facing:"up",triggered:"false"', "dropper"], ["red_shulker_box", 'facing:"up"', "shulker_box"], ["decorated_pot", 'cracked:"false",facing:"north",waterlogged:"false"', "decorated_pot"],
  ["copper_chest", 'facing:"north",type:"single",waterlogged:"false"', "copper_chest"],
];
const templates: Record<string, Cell[]> = {
  room: [[0, chest("single"), `id:"minecraft:chest",${loot}`], [2, chest("right"), `id:"minecraft:chest",${loot}`], [3, chest("left"), `id:"minecraft:chest",${loot}`],
    [5, barrel, `id:"minecraft:barrel",${loot}`], [7, chest("single"), `id:"minecraft:chest",${items}`], [9, barrel, `id:"minecraft:barrel",${items}`]],
  // Containers of the other type, with their own contents.
  other: xs.map((x): Cell => x === 5 || x === 9 ? [x, chest("single"), `id:"minecraft:chest",${items}`] : [x, barrel, `id:"minecraft:barrel",${loot}`]),
  empty: xs.map((x): Cell => x === 5 || x === 9 ? [x, barrel, 'id:"minecraft:barrel"'] : [x, chest("single"), 'id:"minecraft:chest"']),
  stone: all('{Name:"minecraft:stone"}'),
  air: all('{Name:"minecraft:air"}'),
  // No block at all at the places of the containers.
  nothing: [[1, '{Name:"minecraft:stone"}']],
  kinds: kinds.map(([name, states, id], i) => [i * 2, `{Name:"minecraft:${name}",Properties:{${states}}}`, `id:"minecraft:${id}",${loot}`]),
  // More blocks than one Bedrock query may cover.
  big: [[[0, 0, 0], chest("single"), `id:"minecraft:chest",${loot}`], [[47, 23, 47], chest("single"), `id:"minecraft:chest",${loot}`]],
};
const sizeOf = (name: string): Point => name === "big" ? [48, 24, 48] : [13, 1, 1];
const snbt = (name: string, cells: Cell[]) => {
  const palette = [...new Set(cells.map(([, state]) => state))];
  return `{DataVersion:4671,size:[${sizeOf(name)}],entities:[],palette:[${palette}],blocks:[${cells.map(([pos, state, nbt]) => `{pos:[${typeof pos === "number" ? [pos, 0, 0] : pos}],state:${palette.indexOf(state)}${nbt ? `,nbt:{${nbt}}` : ""}}`)}]}`;
};
interface Room {name: string; saved: boolean; base: string; over: string; x: number; z: number; spots: Spots}
/** `saved`: Java placed the containers before the conversion. Otherwise the first load of the converted world does. */
const rooms: Room[] = [
  ...[false, true].flatMap((saved, i) => ["room", "other", "empty", "stone", "air", "nothing", "kinds"].map((over, j): Room => ({
    name: `${saved ? "saved" : "loaded"} ${over}`, saved, base: over === "kinds" ? over : "room", over, x: 1 + i * 16, z: 2 + j * 4,
    spots: over === "kinds" ? Object.fromEntries(kinds.map(([name], i) => [name, [i * 2, 0, 0]])) : spots,
  }))),
  {name: "loaded big", saved: false, base: "big", over: "big", x: 0, z: 48, spots: {near: [0, 0, 0], far: [47, 23, 47]}},
];
const loadBlock = (name: string, posX: number) => `structure_block[mode=load]{mode:"LOAD",name:"probe:${name}",posX:${posX},posY:2,posZ:0,sizeX:${sizeOf(name)[0]},sizeY:${sizeOf(name)[1]},sizeZ:${sizeOf(name)[2]},ignoreEntities:1b}`;
const first = ({x, z}: Room) => `setblock ${x} -59 ${z} redstone_block`, second = ({x, z}: Room) => `setblock ${x + 4} -59 ${z} redstone_block`;
type Drops = Record<string, Record<string, boolean>>;

it("drops the contents of containers under a loaded template only where Java does", async () => {
  const work = mkdtempSync(join(tmpdir(), "je2be-load-loot-"));
  try {
    const source = join(work, "java"), world = join(work, "bedrock"), expected: Drops = {};
    const java = await JavaServer.start();
    try {
      const generated = join(java.worldDirectory, "generated/probe/structure");
      mkdirSync(generated, {recursive: true});
      for (const [name, cells] of Object.entries(templates)) writeFileSync(join(generated, `${name}.nbt`), gzipSync(writeNbt({name: "", tag: readSnbtCompound(new StringReader(snbt(name, cells)))}, "java")));
      await java.exec("forceload add 0 0 47 95");
      await java.exec("tick freeze");
      for (const room of rooms) {
        expect(await java.exec(`setblock ${room.x} -60 ${room.z} ${loadBlock(room.base, 0)}`)).toContain("Changed the block");
        expect(await java.exec(`setblock ${room.x + 4} -60 ${room.z} ${loadBlock(room.over, -4)}`)).toContain("Changed the block");
      }
      for (const room of rooms.filter(room => room.saved)) await java.exec(first(room));
      await java.exec("forceload remove all");
      await java.dump({});
      cpSync(java.worldDirectory, source, {recursive: true});
      await java.exec("forceload add 0 0 47 95");
      for (const room of rooms.filter(room => !room.saved)) await java.exec(first(room));
      for (const room of rooms) {
        expect(await java.exec(`data get block ${room.x} -58 ${room.z} LootTable`), room.name).toContain("simple_dungeon");
        await java.exec(second(room));
        const found: Record<string, boolean> = expected[room.name] = {};
        for (const [spot, [x, y, z]] of Object.entries(room.spots)) found[spot] = (await java.exec(`execute if entity @e[type=item,x=${room.x + x},y=${y - 58},z=${room.z + z},dx=${spot === "large" ? 1 : 0},dy=0,dz=0]`)).includes("Count");
      }
    } finally { await java.stop(); }
    for (const {name, over} of rooms) expect(new Set(Object.values(expected[name]!)), name).toEqual(new Set([over === "stone" || over === "air"]));
    if (process.env.JE2BE_LOOT_DUMP) console.log("JAVA", JSON.stringify(expected, null, 1));

    convertWorld(source, world, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    const pack = join(world, "behavior_packs/je2be_init"), manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    // Items are found by the block where they appeared. The pack removes some in the tick of the load.
    writeFileSync(join(pack, "scripts/probe.js"), `
import "./main.js";
import { system, world } from "@minecraft/server";
const spawned = new Map();
world.afterEvents.entitySpawn.subscribe(({entity}) => {
 if (entity.isValid && entity.typeId === "minecraft:item") spawned.set(entity.id, {entity, at: ["x", "y", "z"].map(axis => Math.floor(entity.location[axis]))});
});
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
 if (id !== "probe:items") return;
 const dim = world.getDimension("overworld");
 const blocks = ${JSON.stringify(rooms)}.map(({name, x, z, spots}) => [name, Object.values(spots).map(([dx, dy, dz]) => dim.getBlock({x: x + dx, y: dy - 58, z: z + dz})?.typeId.slice(10))]);
 const alive = [...spawned.values()].filter(({entity}) => entity.isValid);
 console.warn("LOOT_RESULT " + JSON.stringify({blocks: Object.fromEntries(blocks), items: alive.map(({at}) => at), all: dim.getEntities({type: "minecraft:item"}).length}));
});
`);
    const bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 47, 95]});
    let seen = 0;
    const probe = async () => {
      bds.console("scriptevent probe:items x");
      const results = () => bds.log.filter(line => line.includes("LOOT_RESULT "));
      await bds.waitForLog(() => results().length > seen, 30_000, "items");
      return JSON.parse(results()[seen++]!.split("LOOT_RESULT ")[1]!) as {blocks: Record<string, string[]>; items: Point[]; all: number};
    };
    try {
      const cmd = async (command: string) => expect(await bds.exec(command), command).toMatchObject({ok: true});
      await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
      await waitBedrockTicks(bds, 40);
      for (const room of rooms.filter(room => !room.saved)) await cmd(first(room));
      await waitBedrockTicks(bds, 20);
      const before = await probe();
      expect(before.all).toBe(0);
      const placed: Record<string, string[]> = {room: ["chest", "chest", "barrel", "chest", "barrel"], kinds: kinds.map(([name]) => name), big: ["chest", "chest"]};
      for (const room of rooms) expect(before.blocks[room.name], room.name).toEqual(placed[room.base]);
      for (const room of rooms) await cmd(second(room));
      await waitBedrockTicks(bds, 20);
      const {blocks, items, all} = await probe();
      // Every item was seen when it appeared.
      expect(items).toHaveLength(all);
      const drops: Drops = {};
      for (const room of rooms) drops[room.name] = Object.fromEntries(Object.entries(room.spots).map(([spot, [x, y, z]]) => [spot,
        items.some(at => at[1] === y - 58 && at[2] === room.z + z && (at[0] === room.x + x || spot === "large" && at[0] === room.x + x + 1))]));
      if (process.env.JE2BE_LOOT_DUMP) console.log("BEDROCK", JSON.stringify({drops, blocks}, null, 1));
      // Bedrock deletes the items that are already in a container, where Java drops them (#2252).
      const lostItems = Object.fromEntries(rooms.filter(({over}) => over === "stone" || over === "air").map(({name}) => [name, {...expected[name], filled: false, filledBarrel: false}]));
      expect(drops).toEqual({...expected, ...lostItems});
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
