import { beforeEach, expect, it, vi } from "vitest";

interface FakeBlock { typeId: string; facing: number; triggered: boolean; slots: (string | undefined)[] }
const fake = vi.hoisted(() => ({tick: 0, blocks: new Map<string, unknown>(), properties: new Map<string, string>()}));
vi.mock("@minecraft/server", () => ({
  system: {get currentTick() { return fake.tick; }}, BlockVolume: class { constructor(readonly from: unknown, readonly to: unknown) {} },
  world: {getDynamicPropertyIds: () => [...fake.properties.keys()], getDimension: () => ({
    getBlock: ({x, y, z}: {x: number; y: number; z: number}) => blockAt(x, y, z),
    getBlocks: ({from, to}: {from: {x: number}; to: {x: number}}) => ({getBlockLocationIterator: () => [...blocks()].filter(([key, {typeId}]) => typeId === "minecraft:dispenser" && Number(key.split(" ")[0]) >= from.x && Number(key.split(" ")[0]) <= to.x)
      .map(([key]) => { const [x, y, z] = key.split(" ").map(Number); return {x, y, z}; })}),
  })},
}));
vi.mock("./native.ts", () => ({bedrockDimension: (id: string) => id}));
vi.mock("./potion-effects.ts", () => ({
  thrownPotions: new Set(["minecraft:splash_potion", "minecraft:lingering_potion"]),
  customEffects: ({effect}: {effect: string}) => effect === "plain" ? [] : [{type: effect, amplifier: 0, duration: 9, showParticles: true}],
}));
import { dispensedPotion, findShots, inFront, setDispensers, takenPotions, trackDispensers, watchDispensers } from "./dispensers.ts";

const blocks = () => fake.blocks as Map<string, FakeBlock>;
function blockAt(x: number, y: number, z: number) {
  const block = blocks().get(`${x} ${y} ${z}`);
  return block && {typeId: block.typeId, permutation: {getState: (name: string) => name === "triggered_bit" ? block.triggered : block.facing},
    getComponent: () => ({container: {size: 9, getItem: (slot: number) => block.slots[slot] ? {typeId: "minecraft:splash_potion", effect: block.slots[slot]} : undefined}})};
}
const world = "minecraft:overworld", east = 5, west = 4;
const place = (x: number, slots: string[], facing = east) => { const block: FakeBlock = {typeId: "minecraft:dispenser", facing, triggered: false, slots}; blocks().set(`${x} 0 0`, block); return block; };
const save = (key: string, value: string | undefined) => { if (value === undefined) fake.properties.delete(key); else fake.properties.set(key, value); };
/** One tick: blocks, then the runtime with its commands. */
function tick(change?: () => void, commands?: () => void) { fake.tick++; change?.(); findShots(); commands?.(); watchDispensers(); }
/** Power a dispenser and let it shoot a slot as Bedrock does. */
function shoot(block: FakeBlock, slot: number, refill?: string) {
  tick(() => { block.triggered = true; });
  for (let i = 0; i < 3; i++) tick();
  tick(() => { block.slots[slot] = refill; });
}
const shot = (x: number) => dispensedPotion(world, {x, y: 0.35, z: 0.5}, "minecraft:splash_potion")?.effects.map(({type}) => type);

beforeEach(() => { fake.blocks.clear(); fake.properties.clear(); fake.tick = 0; setDispensers([[world, [0, 0, 0]]], save); });

it("names the potion of the slot that a dispenser emptied, once", () => {
  for (let start = 0; start < 3; start++) {
    const block = place(0, ["speed", "poison", "plain"]);
    for (let i = 0; i <= start; i++) tick();
    shoot(block, 1);
    expect(shot(-1.2)).toBeUndefined();
    expect(shot(1.7)).toEqual(["poison"]);
    expect(shot(1.7)).toBeUndefined();
    tick(() => { block.triggered = false; });
    // The next pulse comes at once.
    shoot(block, 2);
    expect(shot(1.7)).toEqual([]);
    tick(() => { block.triggered = false; });
  }
});

it("tells the place of a potion that broke in its first tick", () => {
  shoot(place(0, ["speed"], west), 0);
  expect(dispensedPotion(world, {x: -0.6, y: 0.4, z: 0.5})).toMatchObject({type: "minecraft:splash_potion", from: {x: 0.5 - 0.7, y: 0.5, z: 0.5}});
});

it("is not misled by commands and hoppers that change the contents", () => {
  const block = place(0, ["speed", "poison"]);
  tick(() => { block.triggered = true; });
  tick(); tick();
  // A command replaces the potions in the tick before the shot, and fills the slot again after it.
  tick(undefined, () => { block.slots = ["weakness", "poison"]; });
  tick(() => { block.slots[0] = undefined; }, () => { block.slots[0] = "speed"; });
  expect(shot(1.7)).toEqual(["weakness"]);
  const potion = (type: string) => ({type: "minecraft:splash_potion", effects: [{type, amplifier: 0, duration: 9, showParticles: true}]});
  // A hopper filled the slot again within the tick.
  expect(takenPotions([potion("speed"), potion("speed")], [potion("speed"), potion("speed")])).toEqual([potion("speed")]);
  expect(takenPotions([potion("speed"), potion("poison")], [potion("speed"), potion("poison")])).toEqual([]);
  expect(takenPotions([potion("speed"), potion("poison")], [potion("poison"), potion("poison")])).toEqual([potion("speed")]);
});

it("ignores a dispenser that stays powered, and sees it again after the power ended", () => {
  const block = place(0, ["speed"]);
  block.triggered = true;
  for (let i = 0; i < 20; i++) tick();
  tick(() => { block.slots = []; });
  expect(shot(1.7)).toBeUndefined();
  tick(() => { block.triggered = false; block.slots = ["speed"]; });
  shoot(block, 0);
  expect(shot(1.7)).toEqual(["speed"]);
});

it("learns of dispensers that commands place and forgets those that are gone", () => {
  const run = (command: string, apply: () => void) => { const settle = trackDispensers(world, undefined, command); apply(); settle?.(); };
  run("setblock 5 0 0 dispenser", () => place(5, ["speed"]));
  run("clone 5 0 0 5 0 0 7 0 0", () => place(7, ["poison"]));
  expect([...fake.properties.keys()]).toEqual([`je2be:dispenser:${world} 5 0 0`, `je2be:dispenser:${world} 7 0 0`]);
  setDispensers([], save);
  shoot(blocks().get("7 0 0")!, 0);
  expect(shot(8.7)).toEqual(["poison"]);
  blocks().get("5 0 0")!.typeId = "minecraft:stone";
  for (let i = 0; i < 3; i++) tick();
  expect([...fake.properties.keys()]).toEqual([`je2be:dispenser:${world} 7 0 0`]);
  // Worlds without such potions follow nothing.
  setDispensers(undefined, save);
  expect(trackDispensers(world, undefined, "setblock 5 0 0 dispenser")).toBeUndefined();
});

it("knows what is in front of a dispenser", () => {
  // Where Bedrock shows the potion at first, measured for each direction.
  expect(inFront([0, 0, 0], [0, -1, 0], {x: 0.5, y: -0.9, z: 0.5})).toBe(true);
  expect(inFront([0, 0, 0], [0, 1, 0], {x: 0.5, y: 1.5, z: 0.5})).toBe(true);
  expect(inFront([0, 0, 0], [0, 0, -1], {x: 0.5, y: 0.35, z: -0.7})).toBe(true);
  expect(inFront([0, 0, 0], [0, 0, 1], {x: 0.5, y: 0.35, z: -0.7})).toBe(false);
  expect(inFront([0, 0, 0], [1, 0, 0], {x: 1.7, y: 0.35, z: 1.5})).toBe(false);
});
