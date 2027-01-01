import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources, waitBedrockTicks } from "@je2be/bridge";
import { collectWarnings, convertWorld, fixedJavaVersion, INIT_LOG_MARK, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { bedrockTemplate, nbtToPlain, readNbt, readSnbtCompound, StringReader, writeNbt, type TemplateMirror, type TemplateRotation } from "@je2be/core";
import { readSavedStructure } from "../../bridge/src/saved-structure.ts";
import { loadScenarioDatapack, startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { javaTicks } from "../../bridge/src/scenario/run.ts";

// #1171: signs, large chests, looks and water of a template. Java loads each rotated and mirrored room in one half of the world, and
// Chunker converts what it saved. The runtime loads the same rooms in the other half. Both halves must hold the same blocks.
// Beta APIs stay off, except for a second run in which a test player clicks the signs.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
type Point = [number, number, number];
const SIZE: Point = [7, 4, 7];
const blocks: [pos: Point, block: string, states?: string, nbt?: string][] = [
  ...Array.from({length: SIZE[0] * SIZE[2]}, (_, i): [Point, string] => [[i % SIZE[0], 0, Math.floor(i / SIZE[0])], "dirt"]),
  [[0, 1, 0], "red_bed", 'facing:"south",occupied:"false",part:"foot"', 'id:"minecraft:bed"'], [[0, 1, 1], "red_bed", 'facing:"south",occupied:"false",part:"head"', 'id:"minecraft:bed"'],
  [[2, 1, 0], "blue_banner", 'rotation:"4"', 'id:"minecraft:banner",patterns:[{color:"red",pattern:"minecraft:stripe_top"},{color:"white",pattern:"minecraft:creeper"}]'],
  [[4, 1, 0], "decorated_pot", 'cracked:"false",facing:"east",waterlogged:"false"', 'id:"minecraft:decorated_pot",sherds:["minecraft:brick","minecraft:angler_pottery_sherd","minecraft:archer_pottery_sherd","minecraft:brick"]'],
  [[6, 1, 0], "zombie_head", 'rotation:"3",powered:"false"', 'id:"minecraft:skull"'],
  [[6, 1, 1], "red_shulker_box", 'facing:"east"', 'id:"minecraft:shulker_box",Items:[{Slot:3b,id:"minecraft:apple",count:2}]'],
  [[2, 1, 2], "potted_cactus"], [[4, 1, 2], "stone"], [[3, 1, 2], "orange_wall_banner", 'facing:"west"', 'id:"minecraft:banner"'],
  [[5, 1, 2], "oak_wall_sign", 'facing:"east",waterlogged:"false"', 'id:"minecraft:sign",is_waxed:1b,back_text:{messages:["","behind","",""],color:"black",has_glowing_text:0b},front_text:{messages:["","","",""],color:"black",has_glowing_text:0b}'],
  [[0, 1, 3], "chest", 'facing:"north",type:"left",waterlogged:"false"', 'id:"minecraft:chest",Items:[{Slot:0b,id:"minecraft:apple",count:1},{Slot:26b,id:"minecraft:stick",count:3}]'],
  [[1, 1, 3], "chest", 'facing:"north",type:"right",waterlogged:"false"', 'id:"minecraft:chest",Items:[{Slot:1b,id:"minecraft:bread",count:4}]'],
  [[3, 1, 3], "chest", 'facing:"north",type:"left",waterlogged:"false"', 'id:"minecraft:chest",LootTable:"probe:bone"'],
  [[4, 1, 3], "chest", 'facing:"north",type:"right",waterlogged:"false"', 'id:"minecraft:chest"'],
  [[6, 1, 3], "trapped_chest", 'facing:"east",type:"left",waterlogged:"false"', 'id:"minecraft:trapped_chest",Items:[{Slot:5b,id:"minecraft:emerald",count:1}]'],
  [[6, 1, 4], "trapped_chest", 'facing:"east",type:"right",waterlogged:"false"', 'id:"minecraft:trapped_chest",Items:[{Slot:6b,id:"minecraft:diamond",count:1}]'],
  // Walls keep the water in.
  ...([[0, 5], [2, 5], [1, 4], [1, 6], [3, 5], [5, 5], [4, 4], [4, 6]] as const).map(([x, z]): [Point, string] => [[x, 1, z], "stone"]),
  [[1, 1, 5], "oak_slab", 'type:"bottom",waterlogged:"true"'], [[4, 1, 5], "seagrass"],
  // A sign that stands free, so that players reach both sides.
  [[3, 2, 3], "stone"],
  [[3, 3, 3], "oak_sign", 'rotation:"2",waterlogged:"false"', `id:"minecraft:sign",is_waxed:0b,front_text:{color:"blue",has_glowing_text:1b,messages:["plain",{text:"red",color:"red"},{score:{name:"#n",objective:"o"}},
    {text:"go",click_event:{action:"run_command",command:"scoreboard players add #front o 1"}}]},back_text:{color:"black",has_glowing_text:0b,messages:[{text:"back",click_event:{action:"run_command",command:"scoreboard players add #back o 1"}},"","",""]}`],
];
const palette = [...new Map(blocks.map(([, name, states = ""]) => [`${name} ${states}`, `{Name:"minecraft:${name}",Properties:{${states}}}`]))];
const template = `{DataVersion:4671,size:[${SIZE}],entities:[],palette:[${palette.map(([, block]) => block)}],
blocks:[${blocks.map(([pos, name, states = "", data]) => `{pos:[${pos}],state:${palette.findIndex(([key]) => key === `${name} ${states}`)}${data ? `,nbt:{${data}}` : ""}}`)}]}`;

const datapack = {functions: {}, lootTables: {"probe:bone": {pools: [{rolls: 1, entries: [{type: "minecraft:item", name: "minecraft:bone"}]}]}}};
const rotations = {NONE: "none", CLOCKWISE_90: "clockwise_90", CLOCKWISE_180: "180", COUNTERCLOCKWISE_90: "counterclockwise_90"} as const, mirrors = {NONE: "none", FRONT_BACK: "front_back", LEFT_RIGHT: "left_right"} as const;
/** The lowest corner of each room. Java loads it there, and Bedrock 32 blocks further south. */
const rooms = (Object.entries(rotations) as [string, TemplateRotation][]).flatMap(([rotation, r], i) => (Object.entries(mirrors) as [string, TemplateMirror][]).map(([mirror, m], j) => ({rotation, mirror, r, m, corner: [i * 8, -58, j * 8] as Point})));
type Room = typeof rooms[number];
const inBedrock = (room: Room): Room => ({...room, corner: [room.corner[0], room.corner[1], room.corner[2] + 32]});
/** The LOAD block is two blocks under the corner. */
const loadAt = ({corner: [x, y, z]}: Room): Point => [x, y - 2, z];
const powerAt = (room: Room) => loadAt(room).map((n, i) => i ? n : n + 1).join(" ");
function loadBlock({rotation, mirror, r, m}: Room): string {
  const {dx, dz} = bedrockTemplate(SIZE, r, m);
  return `structure_block[mode=load]{mode:"LOAD",name:"probe:looks",posX:${-dx},posY:2,posZ:${-dz},sizeX:${SIZE[0]},sizeY:${SIZE[1]},sizeZ:${SIZE[2]},rotation:"${rotation}",mirror:"${mirror}",ignoreEntities:1b}`;
}

type Block = Record<string, unknown>;
/** The blocks of a saved room with their water and what their block entities show. */
function savedRoom(db: string, name: string): Record<string, Block> {
  const {size: [, sy, sz], structure} = nbtToPlain(readNbt(readSavedStructure(db, name), "bedrock").tag) as any;
  const {block_palette: palette, block_position_data: data} = structure.palette.default, found: Record<string, Block> = {};
  (structure.block_indices[0] as number[]).forEach((index, i) => {
    const block = palette[index];
    if (!block || block.name === "minecraft:air") return;
    const be = data[i]?.block_entity_data, wet = palette[structure.block_indices[1][i]]?.name;
    const keep = Object.fromEntries(["color", "Base", "Patterns", "sherds", "Rotation", "facing", "pairlead", "IsWaxed"].flatMap(key => be?.[key] === undefined ? [] : [[key, be[key]]]));
    if (be?.pairx !== undefined) keep.pair = [be.pairx - be.x, be.pairz - be.z];
    if (be?.Rotation !== undefined) keep.Rotation = ((be.Rotation % 360) + 360) % 360;
    if (be?.PlantBlock) keep.plant = [be.PlantBlock.name, be.PlantBlock.states];
    for (const side of ["FrontText", "BackText"]) if (be?.[side]) {
      // Chunker writes the styles and the empty lines in its own way.
      const {Text, SignTextColor, IgnoreLighting} = be[side];
      keep[side] = [String(Text).replace(/§./g, "").replace(/\n+$/, ""), SignTextColor, IgnoreLighting];
    }
    if (be?.Items && !/sign|banner/.test(block.name)) keep.Items = be.Items.map((item: any) => `${item.Slot} ${item.Name} ${item.Count}`).sort();
    found[`${Math.floor(i / (sy * sz))} ${Math.floor(i / sz) % sy} ${i % sz} ${block.name.slice(10)}`] = {...block.states, ...(wet && {wet}), ...keep};
  });
  return found;
}

const withoutBones = (room: Record<string, Block>) => Object.fromEntries(Object.entries(room).map(([key, block]) =>
  [key, Array.isArray(block.Items) ? {...block, Items: block.Items.filter(item => !item.includes("bone"))} : block]));

/** Where a player stands to look at each side of the free sign: on the ground beside it, seen from the middle of its board. */
function viewers(ground: number, [x, y, z]: Point): {side: "front" | "back"; at: Point; yaw: number}[] {
  const yaw = ground * 22.5, out = [-Math.sin(yaw * Math.PI / 180), Math.cos(yaw * Math.PI / 180)] as const;
  return ([["front", 1], ["back", -1]] as const).map(([side, sign]) => ({side, at: [x + 0.5 + sign * 1.5 * out[0], y + 0.8 - 1.62, z + 0.5 + sign * 1.5 * out[1]], yaw: yaw + (sign > 0 ? 180 : 0)}));
}
const signOf = (room: Record<string, Block>, corner: Point) => {
  const [key, block] = Object.entries(room).find(([key]) => key.endsWith(" standing_sign"))!;
  return {ground: Number(block.ground_sign_direction), at: key.split(" ").slice(0, 3).map((n, i) => Number(n) + corner[i]!) as Point};
};

it("restores the signs, large chests, looks and water of rotated and mirrored rooms as Java does", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-load-looks-"));
  try {
    const source = join(work, "java"), world = join(work, "bedrock");
    const javaClicks: Record<string, number[]> = {}, javaChests: Record<string, number> = {};
    const java = await startScenarioJava(datapack, undefined, JavaServer.startCarpet.bind(JavaServer));
    try {
      const generated = join(java.worldDirectory, "generated/probe/structure");
      mkdirSync(generated, {recursive: true});
      writeFileSync(join(generated, "looks.nbt"), gzipSync(writeNbt({name: "", tag: readSnbtCompound(new StringReader(template))}, "java")));
      await loadScenarioDatapack(java, datapack, []);
      await java.exec("forceload add 0 0 31 63");
      await java.exec("tick freeze");
      for (const command of ["scoreboard objectives add o dummy", "scoreboard players set #n o 42", "scoreboard players set #front o 0", "scoreboard players set #back o 0"]) await java.exec(command);
      for (const room of [...rooms, ...rooms.map(inBedrock)]) expect(await java.exec(`setblock ${loadAt(room).join(" ")} ${loadBlock(room)}`)).toContain("Changed the block");
      for (const room of rooms) await java.exec(`setblock ${powerAt(room)} redstone_block`);
      await java.exec("forceload remove all");
      await java.dump({});
      cpSync(java.worldDirectory, source, {recursive: true});
      await java.exec("forceload add 0 0 31 63");
      const bot = "LooksBot";
      await java.spawnFakePlayer(bot, [3, -50, 3]);
      await java.exec(`attribute ${bot} minecraft:gravity base set 0`);
      for (const {rotation, mirror, corner: [x, y, z]} of rooms) {
        const label = `${rotation} ${mirror}`;
        // The sign stands in the middle of every room.
        const at: Point = [x + 3, y + 3, z + 3];
        let ground = -1;
        for (let i = 0; i < 16; i++) if ((await java.exec(`execute if block ${at.join(" ")} oak_sign[rotation=${i}]`)).includes("passed")) ground = i;
        for (const viewer of viewers(ground, at)) {
          await java.exec(`tp ${bot} ${viewer.at.join(" ")} ${viewer.yaw} 0`);
          await java.rightClickFakePlayer(bot);
          await javaTicks(java, 2);
          (javaClicks[label] ??= []).push(Number(/has (-?\d+)/.exec(await java.exec(`scoreboard players get #${viewer.side} o`))?.[1]));
        }
        // Stone counts the joined chests: one half turns to stone, and the other becomes a chest of its own.
        const large = (await Promise.all(["left", "right"].map(type => java.exec(`fill ${x} ${y + 1} ${z} ${x + 6} ${y + 1} ${z + 6} stone replace chest[type=${type}]`)))).map(response => Number(/\d+/.exec(response)?.[0] ?? 0));
        javaChests[label] = large[0]! + large[1]!;
      }
    } finally { await java.stop(); }
    // Each click adds one for its side. Java splits the two large chests when it mirrors them.
    expect(javaClicks).toEqual(Object.fromEntries(rooms.map(({rotation, mirror}, i) => [`${rotation} ${mirror}`, [i + 1, i + 1]])));
    expect(javaChests).toEqual(Object.fromEntries(rooms.map(({rotation, mirror}) => [`${rotation} ${mirror}`, mirror === "NONE" ? 2 : 0])));

    const report = convertWorld(source, world, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    const warnings = collectWarnings(report).filter(w => w.code.startsWith("LOAD_") || w.code.startsWith("WORLD_STRUCTURE"));
    expect(warnings.map(w => [w.code, w.detail])).toEqual([]);

    const bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 31, 63]});
    const db = join(paths.bedrockServer, "worlds/je2be-test/db");
    const names = (room: Room, where: string) => `je2be:${where}_${room.r}_${room.m}`;
    try {
      const cmd = async (command: string) => expect(await bds.exec(command), command).toMatchObject({ok: true});
      await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
      await waitBedrockTicks(bds, 40);
      for (const room of rooms.map(inBedrock)) await cmd(`setblock ${powerAt(room)} redstone_block`);
      await waitBedrockTicks(bds, 40);
      // The first room once more, over its own joined chests.
      for (const block of ["air", "redstone_block"]) { await cmd(`setblock ${powerAt(inBedrock(rooms[0]!))} ${block}`); await waitBedrockTicks(bds, 10); }
      for (const room of rooms) for (const [where, {corner: [x, y, z]}] of [["java", room], ["bedrock", inBedrock(room)]] as const) await cmd(`structure save ${names(room, where)} ${x} ${y} ${z} ${x + 6} ${y + 3} ${z + 6} false disk true`);
      expect(bds.log.filter(line => line.includes("[je2be] LOAD"))).toEqual([]);
    } finally { await bds.stop(); }
    const all = rooms.map(room => ({room, java: savedRoom(db, names(room, "java")), bedrock: savedRoom(db, names(room, "bedrock"))}));
    if (process.env.JE2BE_LOOKS_DUMP) writeFileSync(process.env.JE2BE_LOOKS_DUMP, JSON.stringify(all, null, 1));
    for (const {room, java, bedrock} of all) {
      const label = `${room.rotation} ${room.mirror}`;
      // The loot has a random slot, and the converter leaves it out of the half of a large chest that Java saved.
      const loot = Object.values(bedrock).flatMap(block => (block.Items as string[] | undefined)?.filter(item => item.includes("bone")) ?? []);
      expect(loot, label).toEqual([expect.stringMatching(/^\d+ minecraft:bone 1$/)]);
      expect(withoutBones(bedrock), label).toEqual(withoutBones(java));
    }

    // A player clicks both sides of the free signs that the runtime placed.
    const clicks = all.flatMap(({room, bedrock}) => { const {ground, at} = signOf(bedrock, inBedrock(room).corner); return viewers(ground, at).map(viewer => ({...viewer, sign: at, label: `${room.rotation} ${room.mirror}`})); });
    const initPack = join(world, "behavior_packs/je2be_init"), file = join(initPack, "manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
    manifest.modules[0].entry = "scripts/probe.js";
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    writeFileSync(file, JSON.stringify(manifest));
    writeFileSync(join(initPack, "scripts/probe.js"), `
import * as main from "./main.js";
import { Direction, GameMode, ItemStack, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:clicks") return;
 const found = {};
 try {
  const player = spawnSimulatedPlayer({dimension: world.getDimension("overworld"), x: 3, y: -50, z: 35}, "LooksBot", GameMode.Creative);
  await system.waitTicks(5);
  for (const {label, side, at: [x, y, z], yaw, sign} of ${JSON.stringify(clicks)}) {
   player.teleport({x, y, z}, {rotation: {x: 0, y: yaw}});
   // A use soon after another one is not a first event.
   await system.waitTicks(10);
   player.useItemOnBlock(new ItemStack("minecraft:stick"), {x: sign[0], y: sign[1], z: sign[2]}, Direction.South, {x: 0.5, y: 0.5, z: 0.5});
   await system.waitTicks(3);
   (found[label] ??= []).push(main.session.state.scores.get("#" + side, "o"));
  }
  console.warn("LOOKS_CLICKS " + JSON.stringify(found));
 } catch (e) { console.warn("LOOKS_CLICKS " + JSON.stringify(e + e.stack)); }
});
`);
    const clicking = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, tickingArea: [0, 0, 31, 63]});
    try {
      await clicking.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
      await waitBedrockTicks(clicking, 40);
      for (const room of rooms.map(inBedrock)) expect(await clicking.exec(`setblock ${powerAt(room)} redstone_block`)).toMatchObject({ok: true});
      await waitBedrockTicks(clicking, 40);
      clicking.console("scriptevent probe:clicks x");
      const line = await clicking.waitForLog(line => line.includes("LOOKS_CLICKS "), 60_000, "clicks");
      expect(JSON.parse(line.split("LOOKS_CLICKS ")[1]!)).toEqual(javaClicks);
    } finally { await clicking.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 400_000);
