import { beforeEach, expect, it, vi } from "vitest";

// A world where a clone joins two halves, and a structure placed over them shows them apart, as measured in poc/large-chest.
type Slots = (string | undefined)[];
const fake = vi.hoisted(() => ({tick: 1, floor: false, clones: 0, unloaded: new Set<string>(), boxes: new Map<string, {slots: unknown[]; from: number; size: number}>()}));
vi.mock("@minecraft/server", () => ({
  ItemStack: class {}, BlockVolume: class {},
  system: {get currentTick() { return fake.tick; }},
  world: {structureManager: {
    delete: () => true,
    createFromWorld: (_id: string, _dimension: unknown, low: At, high: At) => [low, high].map(at => fake.boxes.get(key(at))!),
    place: (saved: {slots: unknown[]; from: number}[], _dimension: unknown, low: At) => {
      const high = [...fake.boxes.keys()].find(at => at !== key(low) && fake.boxes.get(at)!.slots === fake.boxes.get(key(low))!.slots)!;
      [key(low), high].forEach((at, i) => fake.boxes.set(at, {slots: saved[i]!.slots.slice(saved[i]!.from, saved[i]!.from + 27), from: 0, size: 27}));
    },
  }},
}));
import type { Block, Container } from "@minecraft/server";
import { awaitsOtherHalf, forgetHalves, inHalf, nextHalves, singleContainer } from "./large-chests.ts";

type At = {x: number; y: number; z: number};
const key = ({x, y, z}: At) => `${x} ${y} ${z}`;
const containerAt = (at: At) => {
  const box = fake.boxes.get(key(at));
  return box && {
    size: box.size, getItem: (slot: number) => box.slots[slot], setItem: (slot: number, item: unknown) => { box.slots[slot] = item; }, clearAll: () => { box.slots.fill(undefined); },
  } as unknown as Container;
};
const dimension = {
  id: "minecraft:overworld", heightRange: {min: -64, max: 320},
  getBlock: (at: At) => fake.unloaded.has(key(at)) ? undefined : ({isAir: !fake.floor && !fake.boxes.has(key(at)), getComponent: () => ({container: containerAt(at)})}),
  setBlockType: (at: At) => { fake.boxes.delete(key(at)); },
  runCommand: (command: string) => {
    fake.clones++;
    const [x, y, z, x2, y2, z2, x3, y3, z3] = command.split(" ").slice(1).map(Number) as number[];
    const a = fake.boxes.get(`${x} ${y} ${z}`)!, b = fake.boxes.get(`${x2} ${y2} ${z2}`)!;
    if (a.slots !== b.slots) throw Error("nothing copied");
    const slots = [...a.slots];
    fake.boxes.set(`${x3} ${y3} ${z3}`, {...a, slots});
    fake.boxes.set(`${x3! + x2! - x!} ${y3} ${z3! + z2! - z!}`, {...b, slots});
    return {successCount: 1};
  },
};
/** Two blocks that form a large chest. The first one has the slots 0-26. */
const join = (first: At, second: At): Slots => {
  const slots: Slots = Array(54).fill(undefined);
  fake.boxes.set(key(first), {slots, from: 0, size: 54});
  fake.boxes.set(key(second), {slots, from: 27, size: 54});
  return slots;
};
const at = (x: number, z = 0): At => ({x, y: 0, z});
const half = (place: At) => singleContainer(containerAt(place)!, {dimension, location: place} as unknown as Block);
const used = (slots: Slots) => slots.flatMap((item, slot) => item ? [[slot, item]] : []);

beforeEach(() => { Object.assign(fake, {tick: fake.tick + 1, floor: false, clones: 0}); fake.boxes.clear(); fake.unloaded.clear(); });

it("tells the halves apart by a copy, which leaves nothing behind", () => {
  for (const [first, second] of [[at(0), at(1)], [at(1), at(0)], [at(0), at(0, 1)], [at(0, 1), at(0)]] as const) {
    fake.tick++;
    fake.boxes.clear();
    const slots = join(first, second);
    half(first)!.setItem(1, "first" as never);
    half(second)!.setItem(1, "second" as never);
    expect(used(slots)).toEqual([[1, "first"], [28, "second"]]);
    expect([half(second)!.size, half(second)!.emptySlotsCount, half(second)!.getItem(1)]).toEqual([27, 26, "second"]);
    half(second)!.clearAll();
    expect(used(slots)).toEqual([[1, "first"]]);
    expect(fake.boxes.size).toBe(2);
  }
  // One copy answers for both halves and the whole tick.
  expect(fake.clones).toBe(4);
});

it("finds the other half between two large chests and looks again after a write", () => {
  join(at(1), at(0));
  const slots = join(at(3), at(2));
  half(at(2))!.setItem(0, "x" as never);
  expect(used(slots)).toEqual([[27, "x"]]);
  const again = join(at(2), at(3));
  forgetHalves();
  half(at(2))!.setItem(0, "x" as never);
  expect(used(again)).toEqual([[0, "x"]]);
});

it("gives no half without room for the copy, and the chosen one without a copy (#1171)", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const slots = join(at(0), at(1));
  fake.floor = true;
  expect([half(at(0)), half(at(0))]).toEqual([undefined, undefined]);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
  inHalf("second", () => half(at(0))!.setItem(1, "chosen" as never));
  expect(used(slots)).toEqual([[28, "chosen"]]);
  const single = {size: 27} as Container;
  expect(singleContainer(single, {} as Block)).toBe(single);
});

it("waits for a half in a chunk that is not loaded, but not for other chunks (#2226)", () => {
  join(at(0), at(1));
  const block = (place: At) => ({dimension, location: place}) as unknown as Block;
  const waits = (place: At) => awaitsOtherHalf(containerAt(place)!, block(place));
  expect([waits(at(0)), nextHalves(block(at(0))), nextHalves(block(at(3)))]).toEqual([false, [at(1)], []]);
  fake.unloaded.add(key(at(-1)));
  expect(waits(at(0))).toBe(false);
  forgetHalves();
  fake.unloaded.add(key(at(1)));
  expect([waits(at(0)), nextHalves(block(at(0)))]).toEqual([true, []]);
  expect(awaitsOtherHalf({size: 27} as Container, block(at(0)))).toBe(false);
});
