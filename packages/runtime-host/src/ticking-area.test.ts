import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Dimension } from "@minecraft/server";

type Placed = {id: string; location: {x: number; y: number; z: number}};
const fake = vi.hoisted(() => ({
  tick: 0, present: [] as Placed[], log: [] as string[],
  /** Runs when an area is created, to choose what BDS loads. */
  onCreate: undefined as (() => void) | undefined,
}));
vi.mock("@minecraft/server", () => ({
  system: {
    get currentTick() { return fake.tick; },
    waitTicks: async (ticks: number) => { fake.tick += ticks; },
    runTimeout: () => 0, clearRun: () => {},
  },
  world: {
    getEntity: (id: string) => fake.present.find(entity => entity.id === id),
    tickingAreaManager: {
      createTickingArea: async (id: string) => { fake.log.push(`${fake.tick} +${id}`); fake.onCreate?.(); },
      removeTickingArea: (id: string) => { fake.log.push(`${fake.tick} -${id}`); },
    },
  },
}));
import { forgetReleasedAreas, loadTickingArea, releaseTickingArea } from "./ticking-area.ts";

const dimension = {id: "minecraft:overworld", getEntities: () => fake.present} as unknown as Dimension;
const area = (x0: number, x1: number) => ({dimension, from: {x: x0 * 16, y: 0, z: 0}, to: {x: x1 * 16, y: 0, z: 0}});
const entity = (id: string, x: number): Placed => ({id, location: {x: x * 16 + 8, y: 64, z: 8}});

beforeEach(() => {
  forgetReleasedAreas();
  Object.assign(fake, {tick: 100, present: [entity("a", 0), entity("b", 1), entity("c", 1)], log: [], onCreate: undefined});
  vi.spyOn(console, "warn").mockReset();
});

describe("loading released chunks again (#1662)", () => {
  it("waits for BDS to unload them", async () => {
    await loadTickingArea("first", area(0, 1));
    releaseTickingArea("first");
    fake.tick += 1;
    await loadTickingArea("second", area(1, 2));
    expect(fake.log).toEqual(["100 +first", "100 -first", "110 +second"]);
  });

  it("does not wait for chunks without entities, or that another area holds", async () => {
    await loadTickingArea("first", area(0, 2));
    await loadTickingArea("hold", area(0, 1));
    releaseTickingArea("first");
    await loadTickingArea("second", area(0, 2));
    expect(fake.log).toEqual(["100 +first", "100 +hold", "100 -first", "100 +second"]);
  });

  it("loads the area once more when a chunk came back without its entities", async () => {
    const all = fake.present;
    await loadTickingArea("first", area(0, 1));
    releaseTickingArea("first");
    let creations = 0;
    fake.onCreate = () => { fake.present = creations++ ? all : all.slice(0, 1); };
    await loadTickingArea("second", area(0, 1));
    expect(fake.log.slice(2)).toEqual(["110 +second", "110 -second", "120 +second"]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("accepts a chunk where only some entities are gone", async () => {
    await loadTickingArea("first", area(0, 1));
    releaseTickingArea("first");
    fake.present = fake.present.slice(0, 2);
    await loadTickingArea("second", area(0, 1));
    expect(fake.log).toHaveLength(3);
  });

  it("gives up with a warning, so that the world still starts", async () => {
    await loadTickingArea("first", area(0, 1));
    releaseTickingArea("first");
    fake.present = fake.present.slice(1);
    await loadTickingArea("second", area(0, 1));
    expect(fake.log.filter(line => line.includes("+second"))).toHaveLength(4);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("1 chunks until the next world load: minecraft:overworld 0 0"));
  });
});
