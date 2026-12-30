import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({decodes: 0, remove: undefined as ((event: {removedEntityId: string}) => void) | undefined}));
vi.mock("@minecraft/server", () => ({
  system: {}, TextPrimitive: class {},
  world: {afterEvents: {entityRemove: {subscribe: (handler: typeof fake.remove) => { fake.remove = handler; }}}},
}));
vi.mock("@je2be/core/host", async original => {
  const core = await original<typeof import("@je2be/core/host")>();
  return {...core, deserializeStorage: (encoded: string) => { fake.decodes++; return core.deserializeStorage(encoded); }};
});
import type { Entity } from "@minecraft/server";
import { copyNbt, equalNbt, nbt, serializeStorage, type EntityField, type EntityFieldUpdate, type NbtCompound } from "@je2be/core/host";
import { parseSnbt, type NbtPathNode } from "@je2be/core";
import { insertNbtPath } from "../../core/src/runtime/nbt-mutation.ts";
import { writeVirtualEntity } from "../../core/src/features/entity_nbt/virtual.ts";
import type { ExecutionHost } from "../../core/src/runtime/execution-host.ts";
import type { RuntimeEntity } from "../../core/src/runtime/context.ts";
import { trackDecodedNbt } from "./decoded-nbt.ts";
import { applyEntityFields, dataChunks, readEntityField, writeCustomData } from "./entity-nbt.ts";

let next = 0;
const compound = (source: string) => parseSnbt(source) as NbtCompound;
function spawn(typeId: "je2be:marker" | "je2be:interaction" | "minecraft:pig", data: NbtCompound) {
  const properties = new Map<string, unknown>();
  const entity = {
    id: `e${next++}`, typeId, properties, triggerEvent: () => {}, getDynamicProperty: (key: string) => properties.get(key),
    setDynamicProperty: (key: string, value: unknown) => { if (value === undefined) properties.delete(key); else properties.set(key, value); },
  } as unknown as Entity & {properties: Map<string, unknown>};
  if (typeId === "je2be:interaction") entity.setDynamicProperty("je2be:interaction_nbt", serializeStorage(compound("{width:1f,height:1f,response:0b,attack:{player:[I;1,2,3,4],timestamp:5L}}")));
  writeCustomData(entity, data);
  return entity;
}
const read = (entity: Entity, key: EntityField) => {
  const field = readEntityField(entity, key);
  if ("error" in field) throw Error(field.error);
  return field.value;
};
const decodesOf = (run: () => unknown) => { const before = fake.decodes; run(); return fake.decodes - before; };
const apply = (entity: Entity, update: EntityFieldUpdate) => applyEntityFields(entity, update, undefined as never);
/** Runs a `data` command's update through the core, on the values that the host really returns. */
const command = (entity: Entity, writes: Parameters<typeof writeVirtualEntity>[2], merge = false, write = (update: EntityFieldUpdate) => apply(entity, update)) => {
  const host = {
    readEntityField: (_: string, key: EntityField) => readEntityField(entity, key),
    writeEntityFields: (_: string, update: EntityFieldUpdate) => { write(update); return {success: true, result: 1}; },
  } as unknown as ExecutionHost;
  return writeVirtualEntity(host, {id: entity.id, type: entity.typeId.replace("je2be", "minecraft")} as RuntimeEntity, writes, merge);
};
const path = (...keys: string[]): NbtPathNode[] => keys.map(key => ({kind: "key", key}));

beforeEach(() => { trackDecodedNbt(); });

it.each(["je2be:marker", "je2be:interaction", "minecraft:pig"] as const)("decodes the data of a %s once until its text changes", type => {
  const entity = spawn(type, compound("{a:1}"));
  // What the runtime wrote needs no decoding, unlike the same text from an earlier start.
  expect(decodesOf(() => { expect(read(entity, "data")).toEqual(compound("{a:1}")); })).toBe(0);
  for (const [key, text] of entity.properties) if (typeof text === "string" && text.includes("\"a\"")) entity.properties.set(key, serializeStorage(compound("{data:{a:7}}")));
  expect(decodesOf(() => { read(entity, "data"); expect(read(entity, "data")).toEqual(compound("{a:7}")); })).toBe(1);
  // The commit is the same again after two writes, and the text is not.
  const commit = () => entity.getDynamicProperty(({"je2be:marker": "je2be:marker_nbt", "je2be:interaction": "je2be:interaction_data_nbt", "minecraft:pig": "je2be:entity_data_nbt"})[type]);
  const first = commit();
  for (const a of [2, 3]) writeCustomData(entity, nbt.compound({a: nbt.int(a)}));
  expect(commit()).toBe(first);
  expect(read(entity, "data")).toEqual(compound("{a:3}"));
  for (const a of [4, 5, 6]) {
    writeCustomData(entity, nbt.compound({a: nbt.int(a)}));
    expect(read(entity, "data")).toEqual(nbt.compound({a: nbt.int(a)}));
  }
});

it("splits a long text into chunks that join again, and never inside a surrogate pair", () => {
  for (const text of ["", "x", "x".repeat(7000), "x".repeat(7001), "x".repeat(6999) + "😀" + "y".repeat(8000), "😀".repeat(9000)]) {
    const chunks = dataChunks(text);
    expect(chunks.join("")).toBe(text);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(7000);
      expect(chunk).not.toMatch(/^[\udc00-\udfff]|[\ud800-\udbff]$/);
    }
  }
});

it("reads interaction fields right after a write, and keeps them over a write of data", () => {
  const entity = spawn("je2be:interaction", compound("{a:1}"));
  expect(decodesOf(() => { read(entity, "attack"); read(entity, "interaction"); read(entity, "width"); })).toBe(1);
  const click = compound("{player:[I;9,8,7,6],timestamp:10L}");
  apply(entity, {interactionFields: {interaction: click, attack: null}});
  expect([read(entity, "interaction"), read(entity, "attack")]).toEqual([click, undefined]);
  expect(decodesOf(() => { writeCustomData(entity, compound("{a:2}")); read(entity, "interaction"); })).toBe(0);
  expect(read(entity, "data")).toEqual(compound("{a:2}"));
});

it("does not mix up entities with the same data", () => {
  const [a, b] = [spawn("je2be:marker", compound("{a:1}")), spawn("je2be:marker", compound("{a:1}"))];
  read(a, "data"); read(b, "data");
  writeCustomData(a, compound("{a:2}"));
  expect([read(a, "data"), read(b, "data")]).toEqual([compound("{a:2}"), compound("{a:1}")]);
});

it("follows a property that something else wrote", () => {
  const entity = spawn("je2be:interaction", compound("{}"));
  read(entity, "width");
  entity.setDynamicProperty("je2be:interaction_nbt", serializeStorage(compound("{width:3f,height:1f,response:0b}")));
  expect(read(entity, "width")).toEqual(nbt.float(3));
});

it.each(["je2be:marker", "je2be:interaction", "minecraft:pig"] as const)("changes no kept value of a %s when a command edits what it read", type => {
  const source = "{n:1,c:{x:1,y:{z:2}},l:[1,2,3],o:[{k:1},{k:2}],i:[I;1,2,3]}";
  const entity = spawn(type, compound(source));
  const edits: [Parameters<typeof writeVirtualEntity>[2], boolean?][] = [
    [[{path: path("data", "n"), value: nbt.int(5)}]],
    [[{path: path("data", "c", "y", "z"), value: nbt.int(5)}]],
    [[{path: path("data", "new", "deep"), value: nbt.int(5)}]],
    [[{path: [...path("data", "l"), {kind: "index", index: 0}], value: nbt.int(5)}]],
    [[{path: [...path("data", "o"), {kind: "all"}, ...path("k")], value: nbt.int(5)}]],
    [[{path: path("data"), value: compound("{c:{x:9,w:1}}")}], true],
    [[{path: path("data", "c", "x"), value: undefined}]],
    [[{path: [...path("data", "l"), {kind: "all"}], value: undefined}]],
    [[{path: path("data", "l"), value: undefined, edit: root => insertNbtPath(root, path("data", "l"), 0, [nbt.int(5)])}]],
  ];
  for (const [writes, merge] of edits) {
    const kept = read(entity, "data")!;
    let written: EntityFieldUpdate | undefined;
    // Without the write, only a change of the kept value could show in the next read.
    expect(command(entity, writes, merge, update => { written = update; })).toMatchObject({success: true});
    expect(equalNbt(written!.data!, compound(source))).toBe(false);
    expect(read(entity, "data")).toBe(kept);
    expect(kept).toEqual(compound(source));
    // With it, the next read has the new value.
    const expected = copyNbt(written!.data!);
    command(entity, writes, merge);
    expect(read(entity, "data")).toEqual(expected);
    writeCustomData(entity, compound(source));
  }
});

it("restores the fields of an interaction when a later part of the update fails", () => {
  const entity = spawn("je2be:interaction", compound("{a:1}"));
  const attack = copyNbt(read(entity, "attack")!);
  const update = {interactionFields: {attack: null, width: nbt.float(2)}, data: compound("{a:2}"), tags: ["x"]};
  Object.assign(entity, {getTags: () => [], addTag: () => false});
  expect(() => apply(entity, update)).toThrow();
  expect([read(entity, "attack"), read(entity, "width"), read(entity, "data")]).toEqual([attack, nbt.float(1), compound("{a:1}")]);
});

it("forgets an entity that is gone", () => {
  const entity = spawn("je2be:marker", compound("{a:1}"));
  read(entity, "data");
  fake.remove!({removedEntityId: entity.id});
  expect(decodesOf(() => read(entity, "data"))).toBe(1);
});
