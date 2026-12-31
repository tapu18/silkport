import type { Entity, Vector3 } from "@minecraft/server";
import { expect, it, vi } from "vitest";

const spots = vi.hoisted(() => ({blocks: new Map<string, string>(), events: {} as Record<string, (event: any) => void>}));
vi.mock("@minecraft/server", () => ({system: {currentTick: 0, runInterval: () => {}}, world: {
  afterEvents: new Proxy({}, {get: (_, name: string) => ({subscribe: (listener: (event: any) => void) => { spots.events[name] = listener; }})}),
}}));
vi.mock("./display.ts", () => ({placeText: () => {}}));
vi.mock("./block-writes.ts", () => ({position: () => undefined, writtenBounds: () => undefined}));
const { javaLocation, raisedBy, settleAbovePlates, trackAbovePlates } = await import("./above-plates.ts");

let ids = 0;
function fake(typeId: string, location: Vector3, width = 0) {
  const properties = new Map<string, unknown>();
  const entity = {
    id: String(++ids), typeId, location, getAABB: () => ({extent: {x: width / 2, y: 0.5, z: width / 2}}),
    dimension: {heightRange: {min: -64, max: 320}, getBlock: ({x, y, z}: Vector3) => ({typeId: spots.blocks.get([x, y, z].join(" ")) ?? "minecraft:air"})},
    teleport: (to: Vector3) => { entity.location = {...to}; },
    getRotation: () => ({x: 0, y: 0}), setRotation: () => {}, riders: 0, getComponent: () => ({getRiders: () => Array(entity.riders)}),
    getDynamicProperty: (key: string) => properties.get(key), setDynamicProperty: (key: string, value: unknown) => { properties.set(key, value); },
  };
  return entity as unknown as Entity & {location: Vector3; riders: number};
}
spots.blocks.set("0 70 0", "minecraft:stone_pressure_plate").set("5 70 0", "minecraft:trip_wire");

it("keeps a stand-in above a plate or a wire, with Java's place (#1763)", () => {
  const marker = fake("je2be:marker", {x: 0.5, y: 70, z: 0.5});
  settleAbovePlates(marker);
  expect(marker.location.y).toBe(70.3125);
  expect(javaLocation(marker)).toEqual({x: 0.5, y: 70, z: 0.5});
  settleAbovePlates(marker);
  expect(marker.location.y).toBe(70.3125);
  // A command moved it to the wire.
  marker.location = {x: 5.5, y: 70.1, z: 0.5};
  expect(raisedBy(marker)).toBe(0);
  settleAbovePlates(marker);
  expect(marker.location.y).toBe(70.5);
  expect(javaLocation(marker).y).toBe(70.1);
  // The wire is gone.
  spots.blocks.delete("5 70 0");
  settleAbovePlates(marker);
  expect(marker.location.y).toBe(70.1);
  expect(marker.getDynamicProperty("je2be:above_plate")).toBeUndefined();
});

it("leaves what does not touch a plate, and what presses one in Java", () => {
  for (const entity of [fake("je2be:marker", {x: 0.5, y: 70.4, z: 0.5}), fake("je2be:marker", {x: 0.5, y: 69.9, z: 0.5}), fake("minecraft:armor_stand", {x: 0.5, y: 70, z: 0.5}), fake("je2be:interaction", {x: 1.5, y: 70, z: 0.5}, 1)]) {
    const before = entity.location;
    settleAbovePlates(entity);
    expect(entity.location).toEqual(before);
  }
});

it("raises an interaction that reaches the plate from the next block", () => {
  const interaction = fake("je2be:interaction", {x: 1.5, y: 70, z: 0.5}, 2);
  settleAbovePlates(interaction);
  expect(raisedBy(interaction)).toBe(0.3125);
});

it("leaves a display in the plate while a mob rides it (#1765)", () => {
  const display = fake("je2be:text_display", {x: 0.5, y: 70, z: 0.5});
  settleAbovePlates(display);
  expect(display.location.y).toBe(70.3125);
  display.riders = 1;
  settleAbovePlates(display);
  expect(display.location.y).toBe(70);
  expect(display.getDynamicProperty("je2be:above_plate")).toBe(70);
  display.riders = 0;
  settleAbovePlates(display);
  expect(display.location.y).toBe(70.3125);
  display.location = {x: 9.5, y: 70, z: 0.5};
  settleAbovePlates(display);
  expect(display.location.y).toBe(70);
  expect(display.getDynamicProperty("je2be:above_plate")).toBeUndefined();
});

it("keeps a stand-in that Java has below the world where Bedrock does not remove it (#1816)", () => {
  const marker = fake("je2be:marker", {x: 0.5, y: -100, z: 0.5});
  settleAbovePlates(marker);
  expect(marker.location.y).toBe(-80);
  expect(javaLocation(marker).y).toBe(-100);
  // The world is loaded again.
  trackAbovePlates();
  spots.events.entityRemove!({removedEntityId: marker.id});
  expect(javaLocation(marker).y).toBe(-80);
  spots.events.entityLoad!({entity: Object.assign(marker, {isValid: true})});
  expect(javaLocation(marker).y).toBe(-100);
  marker.location = {x: 0.5, y: 64, z: 0.5};
  settleAbovePlates(marker);
  expect(marker.location.y).toBe(64);
  // Bedrock keeps this one, which it runs as a mob.
  const frame = fake("je2be:item_frame", {x: 0.5, y: -100, z: 0.5});
  settleAbovePlates(frame);
  expect(frame.location.y).toBe(-100);
});
