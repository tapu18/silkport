import { deserializeStorage, MappingLookup, nbt, nbtToPlain, parseSnbt, type MappingTables, type NbtCompound, type RewriteContext } from "@je2be/core";
import { expect, it } from "vitest";
import { containerLocksInChunk, savedLock, type LockVersions } from "./container-locks.ts";

const chunk = (blockEntity: string, dataVersion: number) => nbt.compound({DataVersion: nbt.int(dataVersion), block_entities: nbt.list("compound", [parseSnbt(blockEntity) as NbtCompound])});
const ctx = {mappings: new MappingLookup({schemaVersion: 1, blocks: [], items: []} as unknown as MappingTables)} as RewriteContext;
const reasons = (blockEntity: string, dataVersion = 5023, context: RewriteContext | undefined = ctx) => {
  const {table, issues} = containerLocksInChunk(chunk(blockEntity, dataVersion), "minecraft:overworld", context, undefined);
  expect(table).toEqual([]);
  return issues.map(issue => issue.reason);
};

it("reports each saved lock that is not reproduced (#1031)", () => {
  expect(reasons('{id:"minecraft:barrel",x:1,y:2,z:3,lock:{components:{"minecraft:unbreakable":{}}}}')).toEqual(["lock condition: unsupported component minecraft:unbreakable"]);
  expect(reasons('{id:"minecraft:barrel",x:1,y:2,z:3,lock:{count:2}}')).toEqual(["BE のブロックを特定できない"]);
  expect(reasons('{id:"minecraft:barrel",x:1,y:2,z:3,Lock:"a"}', 3953)).toEqual(["BE のブロックを特定できない"]);
  expect(reasons('{id:"minecraft:barrel",x:1,y:2,z:3,Lock:""}', 3953)).toEqual([]);
  expect(reasons('{id:"minecraft:barrel",x:1,y:2,z:3}')).toEqual([]);
  // Java ignores the key on a block entity that is not a lockable container.
  expect(reasons('{id:"minecraft:ender_chest",x:1,y:2,z:3,lock:{count:2}}')).toEqual([]);
});

it("keeps a saved Lock as a name, or as the condition that a newer Java makes of it (#1089)", () => {
  const states = {java: {id: "minecraft:barrel", states: {}}, bedrock: {id: "minecraft:barrel", states: {}}};
  const mappings = new MappingLookup({schemaVersion: 1, blocks: [states], items: []} as unknown as MappingTables);
  const saved = (data: string, versions: LockVersions) => {
    const lock = savedLock(parseSnbt(`{id:"minecraft:barrel",${data}}`) as NbtCompound, versions, mappings, () => ({name: "minecraft:barrel", properties: {}}));
    return lock && "lock" in lock && lock.lock ? {...lock, lock: nbtToPlain(deserializeStorage(lock.lock))} : lock;
  };
  const id = "minecraft:barrel", old = {data: 3953, world: 3953}, named = (value: string) => ({components: {"minecraft:custom_name": value}});
  expect(saved('Lock:"a"', old)).toEqual({id, name: "a"});
  // Java 1.21.1 drops both.
  expect([saved('Lock:""', old), saved("Lock:5", old), saved('lock:{items:"minecraft:barrier"}', old)]).toEqual([undefined, undefined, undefined]);
  // Java 1.21.4 reads the name as JSON, and 26.3 as text with quotes.
  expect(saved('Lock:"a"', {data: 3953, world: 4189})).toEqual({id, json: true, lock: named('"a"')});
  expect(saved('Lock:"a"', {data: 3700, world: 5023})).toEqual({id, lock: named('"a"')});
  expect(saved('Lock:"a"', {data: 5023, world: 5023})).toBeUndefined();
});
