import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  entity: undefined as {isValid: boolean; location: {x: number; y: number; z: number}} | undefined, elsewhere: "",
  block: undefined as string | undefined, looks: 0, base: "Retracted",
}));
vi.mock("@minecraft/server", () => ({BlockPistonState: {Expanding: "Expanding", Retracting: "Retracting"}, system: {currentTick: 1}, world: {
  getEntity: () => fake.entity,
  getDimension: () => ({getBlock: () => {
    fake.looks++;
    if (fake.block === "outside") throw Error("LocationOutOfWorldBoundariesError");
    // Bedrock takes granite for stone.
    const base = {location: {x: 0, y: 0, z: 0}, getComponent: () => ({state: fake.base})};
    return fake.block && {...base, typeId: fake.block, permutation: {getState: () => 1}, offset: ({x, y, z}: {x: number; y: number; z: number}) => `${x} ${y} ${z}` === "0 -1 0" ? base : undefined, matches: (id: string, states: {lit?: boolean} = {}) => (id === fake.block || id === "minecraft:stone" && fake.block === "minecraft:granite") && states.lit !== false};
  }}),
}}));
vi.mock("./above-plates.ts", () => ({isRaised: () => fake.elsewhere === "plate"}));
vi.mock("./passengers.ts", () => ({isDisplayRider: () => fake.elsewhere === "display"}));
vi.mock("./entity-state.ts", () => ({isDying: () => fake.elsewhere === "dying"}));
vi.mock("./replaced-entities.ts", () => ({currentId: (id: string) => fake.elsewhere === "replaced" ? "other" : id}));
vi.mock("./native.ts", () => ({bedrockDimension: (id: string) => id}));
import { directReads } from "./direct-reads.ts";

beforeEach(() => { fake.entity = {isValid: true, location: {x: 1, y: 2, z: 3}}; fake.elsewhere = ""; fake.block = "minecraft:stone"; fake.looks = 0; });

it("tells that an entity is where the host saw it, only for the same answer", () => {
  const watch = directReads.position("7");
  expect(watch.same("1,2,3")).toBe(false);
  watch.watch("1,2,3", [1, 2, 3]);
  expect([watch.same("1,2,3"), watch.same("4,2,3")]).toEqual([true, false]);
  fake.entity!.location = {x: 1, y: 2, z: 3.5};
  expect(watch.same("1,2,3")).toBe(false);
  fake.entity!.location = {x: 1, y: 2, z: 3};
  fake.entity!.isValid = false;
  expect(watch.same("1,2,3")).toBe(false);
});

it.each(["plate", "display", "dying", "replaced"])("leaves an entity to the host whose place in Java is another one: %s", why => {
  const before = directReads.position("7"), since = directReads.position("7");
  before.watch("1,2,3", [1, 2, 3]);
  fake.elsewhere = why;
  since.watch("1,2,3", [1, 2, 3]);
  expect([before.same("1,2,3"), since.same("1,2,3")]).toEqual([false, false]);
});

it("does not watch an entity that Bedrock has at another place than the host said, or does not have", () => {
  const watch = directReads.position("7");
  watch.watch("1,2.5,3", [1, 2.5, 3]);
  expect(watch.same("1,2.5,3")).toBe(false);
  fake.entity = undefined;
  watch.watch("1,2,3", [1, 2, 3]);
  expect(watch.same("1,2,3")).toBe(false);
});

it("answers conditions on one block with one look at it, and looks again for the next round", () => {
  const ask = (id: string, except?: {lit: boolean}) => (look: ReturnType<typeof directReads.blocks>) => look("0 0 0", "overworld", 0, 0, 0, {id, states: {}, ...(except && {except})});
  const stone = ask("minecraft:stone"), granite = ask("minecraft:granite");
  const first = directReads.blocks();
  expect([stone(first), granite(first), fake.looks]).toEqual([true, false, 1]);
  expect(ask("minecraft:stone", {lit: true})(first)).toBe(false);
  fake.block = "minecraft:granite";
  const second = directReads.blocks();
  expect([stone(second), granite(second), fake.looks]).toEqual([false, true, 2]);
  for (const missing of [undefined, "outside"]) { fake.block = missing; expect(stone(directReads.blocks())).toBeUndefined(); }
});

it("takes the head of a piston that goes out and the base of one that comes back for a moving piston (#1473)", () => {
  const ids = ["moving_block", "piston", "piston_arm_collision"];
  const seen = (block: string, base: string) => {
    Object.assign(fake, {block: `minecraft:${block}`, base});
    const look = directReads.blocks();
    return ids.filter(id => look("0 0 0", "overworld", 0, 0, 0, {id: `minecraft:${id}`, states: {}}));
  };
  const states = ["Expanding", "Expanded", "Retracting", "Retracted"];
  expect(states.map(state => seen("piston", state))).toEqual([["piston"], ["piston"], ["moving_block"], ["piston"]]);
  expect(states.map(state => seen("piston_arm_collision", state))).toEqual([["moving_block"], ["piston_arm_collision"], ["piston_arm_collision"], ["piston_arm_collision"]]);
  expect(seen("moving_block", "Expanding")).toEqual(["moving_block"]);
  expect(seen("stone", "Expanding")).toEqual([]);
});
