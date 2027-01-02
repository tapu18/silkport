import type { WindBurstRules } from "@je2be/core";
import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({tick: 100, on: {} as Record<string, (event: any) => void>, later: [] as (() => void)[], entities: new Map<string, any>()}));
vi.mock("@minecraft/server", () => {
  const signals = new Proxy({}, {get: (_, name: string) => ({subscribe: (listener: any) => { fake.on[name] = listener; }})});
  return {system: {get currentTick() { return fake.tick; }, run: (callback: () => void) => { fake.later.push(callback); }}, world: {beforeEvents: signals, afterEvents: signals, getEntity: (id: string) => fake.entities.get(id)}};
});
const still = vi.hoisted(() => new Set<string>());
vi.mock("./no-ai.ts", () => ({isStopped: ({id}: {id: string}) => still.has(id)}));
vi.mock("./eye-height.ts", () => ({javaEyeHeight: () => 0.765}));
vi.mock("./attributes.ts", () => ({javaAttribute: () => 0}));
const {setVersionRules} = await import("./version-rules.ts");
const {tickWindBursts, trackWindBursts} = await import("./wind-bursts.ts");
trackWindBursts();

const entityOf = (id: string, typeId: string) => ({
  id, typeId, isValid: true, location: {x: 0, y: 0, z: 0}, velocity: {x: 0, y: 0, z: 0}, getVelocity() { return {...this.velocity}; },
  clearVelocity() { this.velocity = {x: 0, y: 0, z: 0}; }, applyImpulse({x, y, z}: any) { this.velocity = {x: this.velocity.x + x, y: this.velocity.y + y, z: this.velocity.z + z}; },
  getComponent(name: string) { return name === "minecraft:health" && typeId !== "minecraft:item" ? {} : undefined; }, isFlying: false, isOnGround: false,
  getAABB() { return {center: {...this.location, y: this.location.y + 0.45}, extent: {x: 0.45, y: 0.45, z: 0.45}}; },
});
const item = entityOf("item", "minecraft:item"), pig = entityOf("pig", "minecraft:pig"), player = entityOf("player", "minecraft:player"), stand = entityOf("stand", "je2be:marker");
const all = [item, pig, player, stand];
const dimension = {getEntities: () => all, getBlockFromRay: () => undefined};
/** Bedrock adds a push of its own right after the event. */
const burst = (id: string, x: number) => {
  fake.on.explosion!({dimension, source: {id, typeId: "minecraft:wind_charge_projectile", location: {x, y: 0.2125, z: 0}, getVelocity: () => ({x: -Math.sign(x), y: 0, z: 0})}});
  for (const entity of all) entity.applyImpulse({x: 0.5, y: 0.5, z: 0.5});
};
const hurt = (id: string, victim: unknown, cancel = false, shooter?: unknown) => fake.on.entityHurt!({cancel, hurtEntity: victim, damageSource: {damagingEntity: shooter, damagingProjectile: {id, typeId: "minecraft:wind_charge_projectile"}}});
beforeEach(() => { fake.tick += 100; still.clear(); for (const entity of all) entity.velocity = {x: 0.1, y: 0, z: 0}; });

it("gives an item its own velocity back in worlds whose bursts leave items", () => {
  setVersionRules({});
  burst("a", 1);
  burst("b", -1);
  fake.tick += 2;
  tickWindBursts();
  expect(item.velocity).toEqual({x: 0.1, y: 0, z: 0});
});

it("adds up the pushes of the bursts of one tick, without those of Bedrock", () => {
  setVersionRules({windBurstRules: {origin: "start", power: [1.2, 1.2], scale: 1, breeze: [3, 3], struck: "start", fromShooter: true}});
  burst("a", 1);
  burst("b", 1);
  fake.tick++;
  tickWindBursts();
  const push = 1 - Math.hypot(1, 0.2125) / 2.4;
  expect(item.velocity.x).toBeCloseTo(0.1 - 2 * push, 6);
  expect([item.velocity.y, item.velocity.z]).toEqual([0, 0]);
});

it("waits for the hit where the burst is just off the block", () => {
  setVersionRules({windBurstRules: {origin: "hit", power: [1.2, 1.2], scale: 1, breeze: [3, 3], struck: "start", fromShooter: true}});
  burst("a", 1);
  fake.tick++;
  tickWindBursts();
  expect(item.velocity.y).toBe(0.5);
  fake.on.projectileHitBlock!({projectile: {id: "a"}, location: {x: 1.25, y: 0.2125, z: 0}, getBlockHit: () => ({face: "West"})});
  expect(item.velocity.x).toBeCloseTo(0.1 - (1 - Math.hypot(1, 0.2125) / 2.4), 6);
  expect(item.velocity.y).toBe(0);
});

const near: WindBurstRules = {origin: "start", power: [1.2, 1.2], scale: 1, breeze: [3, 3], struck: "start", fromShooter: true}, bedrock = {x: 0.6, y: 0.5, z: 0.5};
const settled = () => { fake.tick += 2; tickWindBursts(); };

it("gives mobs the push of Java, and leaves stand-ins to Bedrock", () => {
  setVersionRules({windBurstRules: near});
  burst("a", 1);
  settled();
  const push = (1 - Math.hypot(1, 0.2125) / 2.4) / Math.hypot(1, 0.765 - 0.2125);
  expect(pig.velocity.x).toBeCloseTo(0.1 - push, 6);
  expect(pig.velocity.y).toBeCloseTo(push * (0.765 - 0.2125), 6);
  expect(player.velocity).toEqual(pig.velocity);
  expect(stand.velocity).toEqual(bedrock);
});

it("takes the gravity on the ground off the push of a mob", () => {
  setVersionRules({windBurstRules: near});
  Object.assign(pig, {isOnGround: true});
  try { burst("a", 1); } finally { Object.assign(pig, {isOnGround: false}); }
  settled();
  expect(pig.velocity.y).toBeCloseTo(player.velocity.y - 0.0784, 6);
});

it("leaves players to Bedrock since 1.21", () => {
  for (const rules of [undefined, {...near, origin: "hit" as const}]) {
    player.velocity = {x: 0.1, y: 0, z: 0};
    setVersionRules({windBurstRules: rules});
    burst("a", 1);
    settled();
    expect(player.velocity).toEqual(bedrock);
  }
});

it("throws the mob that the charge hit away from who shot it, unless nobody did or the hit was cancelled", () => {
  setVersionRules({windBurstRules: near});
  const after = (cancel: boolean, shooter?: unknown) => {
    pig.velocity = {x: 0.1, y: 0, z: 0};
    hurt("a", pig, cancel, shooter);
    burst("a", 1);
    settled();
    return pig.velocity;
  };
  const shooter = {id: "shooter", isValid: true, location: {x: 0, y: 0, z: 5}}, burstOnly = after(false);
  expect(after(true, shooter)).toEqual(burstOnly);
  const {x, z} = after(false, shooter);
  expect([x, z]).toEqual([expect.closeTo(burstOnly.x - 0.05, 6), expect.closeTo(burstOnly.z - 0.4, 6)]);
});

it("throws what the charge hit along its flight since 1.21, a player too", () => {
  setVersionRules({});
  for (const hit of [pig, player]) {
    hit.velocity = {x: 0, y: 0, z: 0};
    hurt("a", hit);
    burst("a", 1);
    fake.on.projectileHitEntity!({projectile: {id: "a"}, getEntityHit: () => ({entity: hit})});
    // From where it was launched, the box of 0.45 is half a tick away.
    const from = 0.45, by = (1 - Math.hypot(from, 0.2125) / 2.4) * 1.22 / Math.hypot(from, 0.765 - 0.2125);
    expect(hit.velocity.x).toBeCloseTo(-0.4 - from * by, 6);
    expect(hit.velocity.y).toBeCloseTo((0.765 - 0.2125) * by, 6);
  }
});

it("does not move a mob with NoAI, hit or not", () => {
  setVersionRules({windBurstRules: near});
  still.add("pig");
  hurt("a", pig);
  burst("a", 1);
  settled();
  expect(pig.velocity).toEqual({x: 0.1, y: 0, z: 0});
});

it("removes the charges that may be touching a player who leaves, after the event", () => {
  const removed: string[] = [];
  const charge = (id: string, x: number, dimension = "overworld") => {
    const entity = {...entityOf(id, "minecraft:breeze_wind_charge_projectile"), location: {x, y: 1, z: 0}, dimension: {id: dimension}, remove() { removed.push(id); }};
    fake.entities.set(id, entity);
    fake.on.entitySpawn!({entity});
  };
  charge("touching", 0.7);
  charge("far", 9);
  charge("elsewhere", 0.7, "nether");
  fake.on.playerLeave!({player: {location: {x: 0, y: 0, z: 0}, dimension: {id: "overworld"}}});
  expect(removed).toEqual([]);
  for (const callback of fake.later.splice(0)) callback();
  expect(removed).toEqual(["touching"]);
  fake.entities.clear();
  tickWindBursts();
});
