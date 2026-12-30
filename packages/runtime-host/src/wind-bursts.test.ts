import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({tick: 100, on: {} as Record<string, (event: any) => void>}));
vi.mock("@minecraft/server", () => {
  const signals = new Proxy({}, {get: (_, name: string) => ({subscribe: (listener: any) => { fake.on[name] = listener; }})});
  return {system: {get currentTick() { return fake.tick; }}, world: {beforeEvents: signals, afterEvents: signals, getEntity: () => undefined}};
});
const {setWindBurstRules, tickWindBursts, trackWindBursts} = await import("./wind-bursts.ts");
trackWindBursts();

const item = {
  id: "item", isValid: true, location: {x: 0, y: 0, z: 0}, velocity: {x: 0, y: 0, z: 0}, getVelocity() { return {...this.velocity}; },
  clearVelocity() { this.velocity = {x: 0, y: 0, z: 0}; }, applyImpulse({x, y, z}: any) { this.velocity = {x: this.velocity.x + x, y: this.velocity.y + y, z: this.velocity.z + z}; },
};
const dimension = {getEntities: () => [item], getBlockFromRay: () => undefined};
/** Bedrock adds a push of its own right after the event. */
const burst = (id: string, x: number) => {
  fake.on.explosion!({dimension, source: {id, typeId: "minecraft:wind_charge_projectile", location: {x, y: 0.2125, z: 0}}});
  item.applyImpulse({x: 0.5, y: 0.5, z: 0.5});
};
beforeEach(() => { fake.tick += 100; item.velocity = {x: 0.1, y: 0, z: 0}; });

it("gives an item its own velocity back in worlds whose bursts leave items", () => {
  setWindBurstRules(undefined);
  burst("a", 1);
  burst("b", -1);
  fake.tick++;
  tickWindBursts();
  expect(item.velocity).toEqual({x: 0.1, y: 0, z: 0});
});

it("adds up the pushes of the bursts of one tick, without those of Bedrock", () => {
  setWindBurstRules({origin: "start", power: [1.2, 1.2], scale: 1, breeze: [3, 3]});
  burst("a", 1);
  burst("b", 1);
  fake.tick++;
  tickWindBursts();
  const push = 1 - Math.hypot(1, 0.2125) / 2.4;
  expect(item.velocity.x).toBeCloseTo(0.1 - 2 * push, 6);
  expect([item.velocity.y, item.velocity.z]).toEqual([0, 0]);
});

it("waits for the hit where the burst is just off the block", () => {
  setWindBurstRules({origin: "hit", power: [1.2, 1.2], scale: 1, breeze: [3, 3]});
  burst("a", 1);
  fake.tick++;
  tickWindBursts();
  expect(item.velocity.y).toBe(0.5);
  fake.on.projectileHitBlock!({projectile: {id: "a"}, location: {x: 1.25, y: 0.2125, z: 0}, getBlockHit: () => ({face: "West"})});
  expect(item.velocity.x).toBeCloseTo(0.1 - (1 - Math.hypot(1, 0.2125) / 2.4), 6);
  expect(item.velocity.y).toBe(0);
});
