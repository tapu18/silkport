import { beforeEach, expect, it, vi } from "vitest";

// Positions and velocities are what BDS showed for a protocol client (poc/item-thrower/observe-client.ts).
const fake = vi.hoisted(() => ({
  listeners: new Map<string, (event: unknown) => void>(), players: [] as unknown[], delays: new Map<string, number>(), tick: 0,
}));
vi.mock("@minecraft/server", () => ({
  world: {afterEvents: new Proxy({}, {get: (_, name) => ({subscribe: (listener: (event: unknown) => void) => { fake.listeners.set(String(name), listener); }})})},
  system: {get currentTick() { return fake.tick; }},
}));
vi.mock("./dropped-item.ts", () => ({
  pickupDelay: ({id}: {id: string}) => fake.delays.get(id), setPickupDelay: ({id}: {id: string}, ticks: number) => { fake.delays.set(id, ticks); },
}));
vi.mock("./java-uuid.ts", () => ({ensureJavaUuid: () => [0, 0, 0, 0], uuidString: ({id}: {id: string}) => `uuid-${id}`}));
import type { Entity } from "@minecraft/server";
import { markGive, markThrowerWritten, settleThrown, throwerProperty, trackThrownItems } from "./thrown-items.ts";

type V = [number, number, number];
const vector = ([x, y, z]: V) => ({x, y, z});
let count = 0;
const player = (id: string, view: V, {health = 20, at = [0, 0, 0] as V} = {}) => ({
  id, typeId: "minecraft:player", isValid: true, getHeadLocation: () => vector(at), getViewDirection: () => vector(view), getComponent: () => ({currentValue: health}),
});
const item = (at: V, velocity: V) => {
  const properties = new Map<string, unknown>();
  return {
    id: `item${++count}`, typeId: "minecraft:item", isValid: true, location: vector(at), getVelocity: () => vector(velocity), dimension: {getPlayers: () => fake.players},
    getDynamicProperty: (key: string) => properties.get(key), setDynamicProperty: (key: string, value: unknown) => { properties.set(key, value); },
  } as unknown as Entity;
};
const fire = (name: string, event: unknown) => fake.listeners.get(name)!(event);
// `items` of BDS has no iterator.
const drop = (entity: unknown, ...items: Entity[]) => fire("entityItemDrop", {entity, items: Object.assign(items, {[Symbol.iterator]: undefined})});
const thrower = (entity: Entity) => entity.getDynamicProperty(throwerProperty);
const ahead: V = [0, 0, 1], thrown = () => item([0.001, -0.44, 0.302], [0.001, -0.039, 0.296]);

beforeEach(() => { fake.listeners.clear(); fake.players = []; fake.delays.clear(); fake.tick += 1; trackThrownItems(); });

it.each<[string, V, V, V]>([
  ["ahead", ahead, [0.001, -0.44, 0.302], [0.001, -0.039, 0.296]],
  ["west", [-1, 0, 0], [-0.312, -0.44, -0.013], [-0.306, -0.039, -0.013]],
  ["up", [-0.354, 0.866, 0.354], [-0.108, -0.18, 0.107], [-0.106, 0.215, 0.105]],
  ["down", [0, -1, 0.017], [-0.003, -0.74, 0], [-0.003, -0.333, 0]],
])("finds who threw an item %s before the event", (_, view, at, velocity) => {
  fake.players = [player("other", [-view[0], -view[1], -view[2]]), player("p", view)];
  const dropped = item(at, velocity);
  settleThrown(dropped);
  expect(thrower(dropped)).toBe("uuid-p");
  expect(fake.delays.get(dropped.id)).toBe(40);
});

it("does not take other new items beside a player for thrown ones", () => {
  fake.players = [player("p", ahead)];
  // A block that broke, a mob's loot, and what a dead player leaves.
  for (const [at, velocity] of [[[-0.119, -1.174, 1.922], [-0.071, 0.157, -0.061]], [[1.671, -1.57, 0.001], [0.032, 0.2, -0.099]], [[-0.082, -0.24, -0.031], [-0.081, 0.157, -0.03]]] as [V, V][]) {
    const other = item(at, velocity);
    settleThrown(other);
    expect(thrower(other)).toBeUndefined();
  }
  const known = thrown();
  fire("entitySpawn", {entity: known});
  settleThrown(known);
  expect(thrower(known)).toBeUndefined();
});

it("takes the thrower from the event, but not for a dead player, a mob or the overflow of give", () => {
  const [byPlayer, byDead, byMob, given] = [thrown(), thrown(), thrown(), thrown()];
  drop(player("p", ahead), byPlayer);
  drop(player("p", ahead, {health: 0}), byDead);
  drop({...player("z", ahead), typeId: "minecraft:zombie"}, byMob);
  markGive();
  drop(player("p", ahead), given);
  expect([byPlayer, byDead, byMob, given].map(thrower)).toEqual(["uuid-p", undefined, undefined, undefined]);
  expect([byPlayer, byDead, byMob, given].map(({id}) => fake.delays.get(id))).toEqual([40, 40, undefined, undefined]);
});

it("counts the pickup delay of an item dropped after the functions from the next tick", () => {
  const dropped = item([0, -0.4, 0], [0, 0, 0.3]);
  drop(player("p", ahead), dropped);
  expect([thrower(dropped), fake.delays.get(dropped.id)]).toEqual(["uuid-p", 41]);
});

it("keeps what a function wrote before the event", () => {
  const dropped = thrown();
  markThrowerWritten(dropped);
  fake.delays.set(dropped.id, 0);
  drop(player("p", ahead), dropped);
  expect(thrower(dropped)).toBeUndefined();
  expect(fake.delays.get(dropped.id)).toBe(0);
});
