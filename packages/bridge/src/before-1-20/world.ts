import { blockAt, blockEntities, child, commandBlocksInChunk, nbtToPlain } from "@je2be/core";
import { collectInitialWorldSettings, JavaWorld, readGzipNbt } from "@je2be/converter";
import { join } from "node:path";
import { waitForJavaChunk, type JavaServer } from "../java.ts";

/** The same small world on every version (#1671). Each command has to succeed on all of them. */
const worldCommands = [
  'scoreboard objectives add kept dummy {"text":"Kept"}', "scoreboard players set #a kept 42", "scoreboard objectives setdisplay sidebar kept",
  "scoreboard objectives add tr trigger", "scoreboard players enable #a tr",
  "team add red", "team modify red color red", 'team modify red prefix {"text":"P"}', "team join red #a",
  'data merge storage world:data {a:1b,list:[1,2],nested:{text:"x"}}',
  "gamerule keepInventory true", "gamerule doDaylightCycle false", "gamerule doWeatherCycle false", "gamerule doMobSpawning false",
  "time set 6000", "weather rain 1000", "difficulty hard", "worldborder center 8 8", "worldborder set 200",
  "setblock 33 40 1 minecraft:oak_log[axis=x]", "setblock 33 40 2 minecraft:oak_stairs[facing=west,half=top,waterlogged=true]",
  'setblock 34 40 1 minecraft:command_block[facing=east]{Command:"say one",auto:1b}', 'setblock 35 40 1 minecraft:chain_command_block[facing=east,conditional=true]{Command:"say two",auto:1b}',
  'setblock 33 40 4 minecraft:chest{Items:[{Slot:3b,id:"minecraft:stick",Count:2b,tag:{key:1b}}],Lock:"k"}', 'setblock 33 40 5 minecraft:barrel{LootTable:"minecraft:chests/simple_dungeon"}',
  'summon minecraft:pig 40 40 8 {Tags:["w"],NoAI:1b,NoGravity:1b,Silent:1b,CustomName:\'{"text":"Pig"}\'}',
  'summon minecraft:armor_stand 41 40 8 {Tags:["w"],NoGravity:1b,ArmorItems:[{},{},{},{id:"minecraft:stone",Count:1b,tag:{a:1b}}]}',
  "setblock 42 40 9 minecraft:stone", 'summon minecraft:item_frame 42 40 8 {Tags:["w"],Facing:2b,Item:{id:"minecraft:map",Count:1b}}',
  'summon minecraft:marker 43 40 8 {Tags:["w"],data:{v:1}}',
  "execute in minecraft:the_nether run setblock 1 200 1 minecraft:glowstone", 'execute in minecraft:the_nether run summon minecraft:marker 2 200 2 {Tags:["w"]}',
];

/** What the converter's readers take from the saved files. */
export async function readSavedWorld(java: JavaServer) {
  for (const [dimension, x] of [["minecraft:overworld", 32], ["minecraft:the_nether", 0]] as const) {
    await java.exec(`execute in ${dimension} run forceload add ${x} 0`);
    await waitForJavaChunk(java, dimension, [x, 0, 0]);
  }
  for (const command of worldCommands) {
    const answer = await java.exec(command);
    if (/Unknown|Incorrect|Expected|<--\[HERE\]|Unable|Could not|not loaded|No entity/.test(answer)) throw new Error(`${command}: ${answer}`);
  }
  await java.dump({});
  const world = new JavaWorld(java.worldDirectory), { settings, difficultyLock, worldBorders } = collectInitialWorldSettings(java.worldDirectory);
  const level = child(readGzipNbt(join(java.worldDirectory, "level.dat")), "Data");
  const chunk = world.chunk("minecraft:overworld", 2, 0)!;
  const rules = world.gameRules()!;
  const at = (x: number, y: number, z: number) => blockAt(chunk, x, y, z);
  const pos = (entity: { x?: number }) => entity.x;
  const entities = (dimension: string) => [...world.entities(dimension)].map(entity => nbtToPlain(entity) as { id: string; Tags?: string[]; Pos: number[]; [key: string]: unknown })
    .filter(({ Tags }) => Tags?.includes("w")).sort((a, b) => a.Pos[0]! - b.Pos[0]!)
    .map(({ id, Pos, CustomName, ArmorItems, Item, data, Facing }) => ({ id, x: Math.floor(Pos[0]!), CustomName, ArmorItems, Item, data, Facing }));
  return JSON.parse(JSON.stringify({
    dimensions: world.dimensions(),
    scoreboard: world.scoreboard().filter(({ objective }) => objective !== "probe"),
    teams: world.teams(),
    storage: Object.fromEntries([...world.storage()].filter(([id]) => id === "world:data").map(([id, value]) => [id, nbtToPlain(value)])),
    gameRules: { source: rules.source, ...Object.fromEntries(["keepInventory", "doDaylightCycle", "doMobSpawning"].map(rule => [rule, rules.entries.get(rule)?.value])) },
    // The border and the weather timers move on between the command and the save, so only what stays is compared.
    settings: { time: Number(settings.get("Time")?.value), rain: settings.get("rainLevel")?.value, difficulty: child(level, "Difficulty")?.value, difficultyLock },
    worldBorders,
    forced: Object.fromEntries(world.forcedChunks()),
    blocks: [at(33, 40, 1), at(33, 40, 2), at(34, 40, 1), at(33, -64, 1), blockAt(world.chunk("minecraft:the_nether", 0, 0)!, 1, 200, 1)],
    commandBlocks: commandBlocksInChunk(chunk, "minecraft:overworld"),
    blockEntities: blockEntities(chunk).map(entity => nbtToPlain(entity) as { x?: number; id: string; z: number }).filter(({ id }) => /chest|barrel/.test(id))
      .sort((a, b) => a.z - b.z).map(entity => ({ ...entity, LootTableSeed: undefined, x: pos(entity) })),
    entities: Object.fromEntries(["minecraft:overworld", "minecraft:the_nether"].map(dimension => [dimension, entities(dimension)])),
  }, (_, value: unknown) => typeof value === "bigint" ? Number(value) : value)) as Record<string, unknown>;
}
