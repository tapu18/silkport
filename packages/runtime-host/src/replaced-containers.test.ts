import { beforeEach, expect, it, vi } from "vitest";

type Stack = {typeId: string; amount: number};
const fake = vi.hoisted(() => ({blocks: new Map<string, {typeId: string; slots?: unknown[]; record?: unknown; broken?: boolean}>(), spawned: [] as unknown[], unloaded: false}));
vi.mock("@minecraft/server", () => ({
  system: {currentTick: 1}, world: {getDimension: () => dimension, structureManager: {get: () => ({size: {x: 9, y: 1, z: 1}})}},
  BlockVolume: class { constructor(readonly from: Vector3, readonly to: Vector3) {} }, ItemStack: class {},
}));
import type { Vector3 } from "@minecraft/server";
import { watchContainersForCommand } from "./replaced-containers.ts";

const apple: Stack = {typeId: "minecraft:apple", amount: 5}, stick: Stack = {typeId: "minecraft:stick", amount: 40};
const dimension = {
  id: "minecraft:overworld",
  getBlock({x}: Vector3) {
    if (fake.unloaded) return undefined;
    const {typeId, slots, record, broken} = fake.blocks.get(String(x)) ?? {typeId: "minecraft:air"};
    return {typeId, getComponent: (id: string) => {
      if (broken) throw Error("gone");
      if (id === "minecraft:record_player") return record && {getRecord: () => record};
      return slots && {container: {size: slots.length, emptySlotsCount: slots.filter(slot => !slot).length, getItem: (slot: number) => slots[slot]}};
    }};
  },
  getBlocks: (_volume: unknown, {includeTypes}: {includeTypes: string[]}) => ({
    getBlockLocationIterator: () => [...fake.blocks].filter(([, {typeId}]) => includeTypes.includes(typeId)).map(([x]) => ({x: Number(x), y: 0, z: 0})),
  }),
  spawnItem: (stack: Stack, {x, y, z}: Vector3) => { fake.spawned.push([stack.typeId, stack.amount, x, y, z]); },
};
const put = (x: number, typeId: string, rest: object = {}) => { fake.blocks.set(String(x), {typeId: `minecraft:${typeId}`, ...rest}); };
const load = 'structure load "a:b" 0 0 0';
const watch = (command = load) => watchContainersForCommand("overworld", [0, 0, 0], command);

beforeEach(() => { fake.blocks.clear(); fake.spawned.length = 0; fake.unloaded = false; });

it("drops the contents only where the template has no block entity (#2252)", () => {
  put(0, "chest", {slots: [apple, undefined, stick]}); put(1, "barrel", {slots: [apple]}); put(2, "hopper", {slots: [stick]}); put(3, "jukebox", {record: apple}); put(4, "furnace", {slots: [apple]});
  const settle = watch(`execute positioned ~ ~ ~ run ${load}`)!;
  put(0, "stone"); put(1, "chest", {slots: []}); put(2, "air"); put(3, "air");
  // The furnace stays: the template has no block at its place.
  settle();
  expect(fake.spawned).toEqual([["minecraft:apple", 5, 0.5, 0.5, 0.5], ["minecraft:stick", 40, 0.5, 0.5, 0.5], ["minecraft:stick", 40, 2.5, 0.5, 0.5], ["minecraft:apple", 5, 3.5, 0.5, 0.5]]);
});

it("leaves alone empty containers, shulker boxes, other writes and blocks that it cannot see afterwards", () => {
  put(0, "chest", {slots: [undefined]}); put(1, "red_shulker_box", {slots: [apple]});
  expect(watch()).toBeUndefined();
  put(2, "chest", {slots: [apple]});
  expect(watch("fill 0 0 0 8 0 0 air")).toBeUndefined();
  const settle = watch()!;
  fake.unloaded = true;
  settle();
  expect(fake.spawned).toEqual([]);
});

it("reports a container that it cannot read and still drops the others", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  put(0, "chest", {broken: true}); put(1, "chest", {slots: [apple]});
  const settle = watch()!;
  put(0, "air"); put(1, "air");
  settle();
  expect(fake.spawned).toHaveLength(1);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
