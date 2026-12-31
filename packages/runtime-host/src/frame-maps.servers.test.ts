import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { BedrockServer, paths, type ScenarioJavaVersion } from "@je2be/bridge";
import { collectWarnings, INIT_LOG_MARK } from "@je2be/converter";
import { nbt, nbtToPlain, readNbt, writeNbt } from "@je2be/core";
import { readSavedStructure } from "../../bridge/src/saved-structure.ts";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// #1849: the maps in frames that commands summon and write have the number that Chunker gives the maps of saved frames. The world
// has data for the maps 0 and 5, but not for 9.
const cases = {
  saved_0: 1, saved_5: 3, saved_9: 5, saved_none: 7, summoned_0: 9, summoned_5: 11, summoned_9: 13, set: 15, replaced: 17, path: 19, copied: 21, unnamed: 23,
} as const;
type Case = keyof typeof cases;

function writeMaps(world: string, legacy: boolean): void {
  const folder = legacy ? join(world, "data") : join(world, "data/minecraft/maps");
  mkdirSync(folder, {recursive: true});
  for (const id of [0, 5]) writeFileSync(join(folder, legacy ? `map_${id}.dat` : `${id}.dat`), gzipSync(writeNbt({name: "", tag: nbt.compound({
    DataVersion: nbt.int(legacy ? 3700 : 5023),
    data: nbt.compound({
      dimension: nbt.string("minecraft:overworld"), xCenter: nbt.int(0), zCenter: nbt.int(0), scale: nbt.byte(0), trackingPosition: nbt.byte(0), locked: nbt.byte(1),
      colors: {type: "byteArray", value: new Int8Array(128 * 128).fill(5 + id)},
    }),
  })}, "java")));
}

it.each([undefined, "1.20.4"])("numbers the maps of summoned and written frames like those of saved frames (%s)", async version => {
  const legacy = version !== undefined;
  const item = (id: string, map?: number) => `{id:"minecraft:${id}",${legacy ? "Count:1b" : "count:1"}${map === undefined ? "" : legacy ? `,tag:{map:${map}}` : `,components:{"minecraft:map_id":${map}}`}}`;
  const frame = (name: Case, stack?: string) => `summon item_frame ${cases[name]} -56 8 {Tags:["${name}"],Facing:2b${stack ? `,Item:${stack}` : ""}}`;
  const at = (name: Case) => `@e[type=item_frame,tag=${name},limit=1]`, map = (id?: number) => item("filled_map", id);
  const table = {pools: [{rolls: 1, entries: [{type: "minecraft:item", name: "minecraft:filled_map", [legacy ? "functions" : "modifier"]: [
    legacy ? {function: "minecraft:set_nbt", tag: "{map:5}"} : {type: "minecraft:set_components", components: {"minecraft:map_id": 5}}]}]}]};
  const start = [
    frame("summoned_0", map(0)), frame("summoned_5", map(5)), frame("summoned_9", map(9)),
    frame("set", item("clock")), `data modify entity ${at("set")} Item set value ${map(5)}`,
    // The type of the item stays, and only its number changes.
    frame("replaced", map(0)), `item replace entity ${at("replaced")} container.0 with filled_map${legacy ? "{map:5}" : "[map_id=5]"}`,
    frame("path", map(5)), `data modify entity ${at("path")} Item.${legacy ? "tag.map" : 'components."minecraft:map_id"'} set value 0`,
    frame("copied"), `data modify entity ${at("copied")} Item set from entity ${at("saved_5")} Item`,
    frame("unnamed", map()),
    // Outside of frames no structure brings the number.
    `item replace block 25 -56 8 container.0 with filled_map${legacy ? "{map:5}" : "[map_id=5]"}`, "loot insert 25 -56 8 loot t:map",
  ];
  const setup = ["fill 0 -58 9 30 -54 9 obsidian", "setblock 25 -56 8 barrel", frame("saved_0", map(0)), frame("saved_5", map(5)), frame("saved_9", map(9)), frame("saved_none", map()),
    'setblock 2 -58 2 command_block{Command:"function t:start"}'];
  const {work, world, report} = await buildConvertedWorld({description: "", ...(version && {java: {version}}), setup, datapack: {functions: {"t:start": start}, lootTables: {"t:map": table}}, actions: [], observe: {}}, [],
    (java: string, source?: ScenarioJavaVersion) => { writeMaps(java, source !== undefined); return []; });
  let bds: BedrockServer | undefined;
  try {
    bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: [0, 0, 31, 15]});
    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    await bds.exec("setblock 2 -57 2 redstone_block");
    await bds.waitTicks(40);
    expect((await bds.exec("structure save je2be:maps 0 -56 8 25 -56 8 false disk true")).result?.successCount).toBe(1);
    const {log} = bds;
    await bds.stop();
    bds = undefined;
    const root = nbtToPlain(readNbt(readSavedStructure(join(paths.bedrockServer, "worlds/je2be-test/db"), "je2be:maps"), "bedrock").tag) as any;
    const {block_palette: palette, block_position_data: data} = root.structure.palette.default;
    const found = (name: Case) => {
      const x = cases[name], block = palette[root.structure.block_indices[0][x]], {Item: stack} = data[x]?.block_entity_data ?? {};
      return {block: block.name, facing: block.states.facing_direction, map: block.states.item_frame_map_bit, item: stack?.Name, number: stack?.tag?.map_uuid};
    };
    const shows = (number?: string) => ({block: "minecraft:frame", facing: 2, map: 1, item: "minecraft:filled_map", number});
    const expected: Record<Case, string | undefined> = {
      saved_0: "0", saved_5: "5", saved_9: undefined, saved_none: undefined, summoned_0: "0", summoned_5: "5", summoned_9: undefined,
      set: "5", replaced: "5", path: "0", copied: "5", unnamed: undefined,
    };
    expect(Object.fromEntries(Object.keys(cases).map(name => [name, found(name as Case)])), log.join("\n"))
      .toEqual(Object.fromEntries(Object.entries(expected).map(([name, number]) => [name, shows(number)])));
    const barrel = data[25].block_entity_data.Items as {Name: string; Count: number; tag?: {map_uuid?: string}}[];
    expect(barrel.reduce((sum, {Count}) => sum + Count, 0)).toBe(2);
    for (const {Name, tag} of barrel) expect([Name, tag?.map_uuid]).toEqual(["minecraft:filled_map", undefined]);
    // Only the map without data is reported as lost.
    const lost = collectWarnings(report).filter(({detail}) => detail?.includes("地図データがワールドになく"));
    expect(lost.map(({what, code, severity}) => [what, code, severity])).toEqual([[start[2], "DP_ITEM_APPEARANCE", "caution"]]);
    const elsewhere = collectWarnings(report).filter(({detail}) => detail?.includes("コマンドで額縁に入れた地図だけ"));
    expect(elsewhere.map(({what, where, code}) => [code, what ?? where])).toEqual([
      ...[start[6], start.at(-2)].map(line => ["DP_ITEM_APPEARANCE", line]),
      ["DP_ITEM_APPEARANCE", `je2be-scenario data/t/${legacy ? "loot_tables" : "loot_table"}/map.json`],
    ]);
  } finally {
    await bds?.stop();
    rmSync(work, {recursive: true, force: true});
  }
}, 300_000);
