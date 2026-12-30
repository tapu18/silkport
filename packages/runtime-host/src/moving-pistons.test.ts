import { beforeEach, expect, it, vi } from "vitest";

// A world with one piston whose block moves, where structures and `testforblocks` work as measured in poc/moving-piston.
const fake = vi.hoisted(() => ({
  tick: 100, ceiling: false, carried: "iron", extending: true, facing: 4, attached: [] as {x: number; y: number; z: number}[],
  blocks: new Map<string, string>(), start: undefined as ((event: unknown) => void) | undefined, compared: 0,
}));
vi.mock("@minecraft/server", () => ({
  BlockPistonState: {Expanding: "Expanding", Retracting: "Retracting"},
  BlockVolume: class {},
  system: {get currentTick() { return fake.tick; }},
  world: {
    afterEvents: {pistonActivate: {subscribe: (listener: (event: unknown) => void) => { fake.start = listener; }}},
    structureManager: {
      delete: () => true, createFromWorld: () => ({}),
      place: (structure: unknown, _dimension: unknown, at: Vector3) => { fake.blocks.set(key(at), typeof structure === "string" ? structure : "copy"); },
    },
  },
}));
import type { Block, Vector3 } from "@minecraft/server";
import { movingPart, movingPartRoot, movingPartStates, movingPistonRoot, setMovingBlocks, trackPistons } from "./moving-pistons.ts";

const key = ({x, y, z}: Vector3) => `${x} ${y} ${z}`;
const piston = {x: 8, y: 0, z: 8};
const dimension = {
  id: "minecraft:overworld", heightRange: {min: -64, max: 320},
  getBlock: (at: Vector3) => key(at) === key(piston)
    ? {isAir: false, permutation: {getState: () => fake.facing}, getComponent: () => ({isMoving: true, state: fake.extending ? "Expanding" : "Retracting", getAttachedBlocksLocations: () => fake.attached})}
    : {isAir: !fake.ceiling && !fake.blocks.has(key(at))},
  getBlocks: () => ({getBlockLocationIterator: () => [piston]}),
  setBlockType: (at: Vector3) => { fake.blocks.delete(key(at)); },
  runCommand: (command: string) => {
    fake.compared++;
    const [x, y, z] = command.split(" ").slice(7).map(Number), wanted = `je2be:moving_${fake.carried === "iron" ? 1 : 0}_0_${fake.extending ? 1 : 0}`;
    if (fake.blocks.get(key({x: x!, y: y!, z: z!})) !== wanted) throw Error("different");
    return {successCount: 1};
  },
};
const block = (x: number) => ({typeId: "minecraft:moving_block", dimension, location: {x, y: 0, z: 8}}) as unknown as Block;
const read = (x: number) => Object.fromEntries([...movingPistonRoot(block(x)).value].map(([name, tag]) => [name, tag.value]));

beforeEach(() => {
  Object.assign(fake, {tick: fake.tick + 10, ceiling: false, carried: "iron", extending: true, facing: 4, attached: [{x: 9, y: 0, z: 8}], compared: 0});
  fake.blocks.clear();
  setMovingBlocks([["minecraft:gold_block", 1], ["minecraft:iron_block", 1]]);
  trackPistons();
});

it("names the block, its direction and the two halves of a move, and leaves nothing behind", () => {
  const values = {"je2be:moving_block": "minecraft:iron_block", extending: 1, facing: 5, source: 0};
  expect(read(10)).toEqual({...values, progress: 0});
  expect(fake.blocks.size).toBe(0);
  // Read once a tick.
  expect(read(10)).toEqual({...values, progress: 0});
  expect(fake.compared).toBe(2);
  fake.start!({block: {dimension, location: piston}});
  expect(read(10).progress).toBe(0);
  fake.tick++;
  expect(read(10).progress).toBe(0.5);
});

it("finds the block of a retracting piston on the other side of where it was", () => {
  Object.assign(fake, {extending: false, facing: 5, attached: [{x: 6, y: 0, z: 8}], carried: "gold"});
  expect(read(7)).toEqual({"je2be:moving_block": "minecraft:gold_block", progress: 0, extending: 0, facing: 4, source: 0});
});

it("fails when no piston moves the block or there is no room to compare it", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(() => read(12)).toThrow("no moving piston");
  fake.ceiling = true;
  expect(() => read(10)).toThrow("no empty loaded places");
  expect(() => read(10)).toThrow("no empty loaded places");
  expect(warn).toHaveBeenCalledTimes(2);
  // Without a block to compare, the directions need no room.
  fake.tick++;
  setMovingBlocks([]);
  expect(read(10)).toEqual({extending: 1, facing: 5, progress: 0, source: 0});
});

it("reads the head and the base that Java shows as moving, with the values of the part itself (#1473)", () => {
  const part = (typeId: string, state: string, facing: number) => {
    const base = {location: piston, getComponent: () => ({state})}, asked: Vector3[] = [];
    const found = {...base, typeId: `minecraft:${typeId}`, dimension, permutation: {getState: () => facing}, offset: (by: Vector3) => { asked.push(by); return base; }} as unknown as Block;
    const moving = movingPart(found);
    return {asked, states: moving && movingPartStates(moving), root: moving && Object.fromEntries([...movingPartRoot(found, moving).value].map(([name, tag]) => [name, tag.value]))};
  };
  // Bedrock counts the horizontal directions of pistons the other way: 4 is east.
  expect(part("sticky_piston_arm_collision", "Expanding", 4)).toEqual({asked: [{x: -1, y: -0, z: -0}], states: {facing: "east", type: "sticky"},
    root: {"je2be:moving_block": "minecraft:piston_head", progress: 0, extending: 1, facing: 5, source: 1}});
  expect(part("piston", "Retracting", 0)).toEqual({asked: [], states: {facing: "down", type: "normal"},
    root: {"je2be:moving_block": "minecraft:piston", progress: 0, extending: 0, facing: 0, source: 1}});
  fake.start!({block: {dimension, location: piston}});
  fake.tick++;
  expect(part("sticky_piston", "Retracting", 1).root).toMatchObject({"je2be:moving_block": "minecraft:sticky_piston", progress: 0.5});
  for (const [type, state] of [["piston_arm_collision", "Expanded"], ["piston", "Expanding"], ["stone", "Expanding"]] as const) expect(part(type, state, 1).states).toBeUndefined();
});
