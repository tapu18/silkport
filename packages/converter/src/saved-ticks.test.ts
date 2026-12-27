import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MappingLookup, nbtToPlain, parseSnbt, readNbt, type NbtCompound, type PlacedEntity } from "@je2be/core";
import { expect, it } from "vitest";
import { encodeLog, writePendingTicks } from "./bedrock-db.ts";
import { holdUnderEntities, savedTicksInChunk } from "./saved-ticks.ts";

const plate = "minecraft:stone_pressure_plate", bedrock = {id: plate, states: {redstone_signal: 15}};
const mappings = new MappingLookup({
  schemaVersion: 1, source: {}, items: [],
  blocks: [{java: {id: plate, states: {powered: "true"}}, bedrock}, {java: {id: "minecraft:stone", states: {}}, bedrock: {id: "minecraft:stone", states: {}}}],
} as unknown as ConstructorParameters<typeof MappingLookup>[0]);
/** A section of one kind of block. */
const chunk = (block: string, ticks: string) => parseSnbt(`{sections:[{Y:-4b,block_states:{palette:[${block}]}}],block_ticks:[${ticks}]}`) as NbtCompound;
const pressed = `{Name:"${plate}",Properties:{powered:"true"}}`;
const tick = (id: string, t: number) => `{i:"${id}",p:0,t:${t},x:-3,y:-60,z:2}`;

it("takes the saved ticks of pressed parts that are still there (#1765)", () => {
  const ticks = (...args: Parameters<typeof chunk>) => savedTicksInChunk(chunk(...args), "minecraft:overworld", mappings);
  expect(ticks(pressed, tick(plate, 5))).toEqual([{dimension: "minecraft:overworld", pos: [-3, -60, 2], block: bedrock, delay: 5}]);
  expect(ticks(pressed, tick(plate, -2))).toMatchObject([{delay: 0}]);
  expect(ticks('{Name:"minecraft:stone"}', tick(plate, 5))).toEqual([]);
  expect(ticks('{Name:"minecraft:stone"}', tick("minecraft:stone", 5))).toEqual([]);
  expect(ticks(pressed, "")).toEqual([]);
});

it("holds the ticks under the entities that the runtime places later (#1765)", () => {
  const ticks = savedTicksInChunk(chunk(pressed, tick(plate, 5)), "minecraft:the_nether", mappings);
  const delay = (type: string, x: number, y = -60, dimension = "nether") =>
    holdUnderEntities(ticks, [{type, dimension, pos: {x, y, z: 2.5}, rot: {x: 0, y: 0}, tags: [], persistent: true} as unknown as PlacedEntity])[0]!.delay;
  expect(delay("minecraft:armor_stand", -2.5)).toBe(45);
  expect(delay("minecraft:pig", -1.6)).toBe(45);
  expect([delay("minecraft:pig", -1.4), delay("minecraft:pig", -2.5, -59), delay("minecraft:pig", -2.5, -60, "overworld")]).toEqual([5, 5, 5]);
  expect(["je2be:marker", "je2be:interaction", "je2be:text_display"].map(type => delay(type, -2.5))).toEqual([5, 5, 5]);
});

it("writes one record of ticks for each chunk (#1765)", () => {
  const db = mkdtempSync(join(tmpdir(), "je2be-ticks-"));
  try {
    writeFileSync(join(db, "CURRENT"), "MANIFEST-000002\n");
    writeFileSync(join(db, "MANIFEST-000002"), encodeLog(Buffer.of(2, 3, 4, 9)));
    writePendingTicks(db, []);
    expect(readdirSync(db)).toHaveLength(2);
    const at = (dimension: string, x: number, delay: number) => ({dimension, pos: [x, -60, 2] as [number, number, number], block: bedrock, delay});
    writePendingTicks(db, [at("minecraft:overworld", -3, 5), at("minecraft:overworld", -4, 0), at("minecraft:the_nether", -3, 7)]);
    const log = readFileSync(join(db, "000003.log")).subarray(7);
    expect([log.readBigUInt64LE(0), log.readUInt32LE(8)]).toEqual([10n, 2]);
    const key = Buffer.from("ffffffff0000000033", "hex"), start = log.indexOf(key) + key.length + 2;
    const value = nbtToPlain(readNbt(log.subarray(start), "bedrock").tag) as {currentTick: number; tickList: unknown[]};
    expect(value.currentTick).toBe(0);
    expect(value.tickList).toHaveLength(2);
    expect(value.tickList[0]).toMatchObject({x: -3, y: -60, z: 2, blockState: {name: plate, states: {redstone_signal: 15}}});
    expect(log.includes(Buffer.from("ffffffff000000000100000033", "hex"))).toBe(true);
  } finally { rmSync(db, {recursive: true, force: true}); }
});
