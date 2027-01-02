import type { Vector3 } from "@minecraft/server";
import { beforeEach, expect, it, vi } from "vitest";

/** The first layer, and the positions with water in the second one. */
const blocks = new Map<string, string>(), wet = new Set<string>();
let queries = 0;
const commands: string[] = [];
const text = ({x, y, z}: Vector3) => `${x} ${y} ${z}`;
const typeAt = (at: string) => blocks.get(at) ?? "minecraft:air";
vi.mock("@minecraft/server", () => {
  const dimension = {
    runCommand: (command: string) => { commands.push(command); return {successCount: 1}; },
    getBlock: (at: Vector3) => ({
      typeId: typeAt(text(at)), isWaterlogged: wet.has(text(at)), matches: (id: string) => typeAt(text(at)) === id,
      setType: (id: string) => { blocks.set(text(at), id); }, setWaterlogged: () => { wet.delete(text(at)); },
    }),
    getBlocks: ({from, to}: {from: Vector3; to: Vector3}, {includeTypes}: {includeTypes: string[]}) => ({*getBlockLocationIterator() {
      queries++;
      for (let x = from.x; x <= to.x; x++) for (let y = from.y; y <= to.y; y++) for (let z = from.z; z <= to.z; z++) {
        if (wet.has(`${x} ${y} ${z}`) || includeTypes.includes(typeAt(`${x} ${y} ${z}`))) yield {x, y, z};
      }
    }}),
  };
  return {
    system: {currentTick: 1, run: () => {}, runInterval: () => 0}, EquipmentSlot: {}, GameMode: {}, DyeColor: {}, SignSide: {}, ItemStack: class {},
    world: {getDimension: () => dimension, afterEvents: {}, beforeEvents: {}, getDynamicPropertyIds: () => []}, LiquidType: {Water: "Water"},
    BlockVolume: class { from; to; constructor(from: Vector3, to: Vector3) { this.from = from; this.to = to; } },
    BlockPermutation: {resolve: (id: string) => ({canContainLiquid: () => id.endsWith("slab") || id.endsWith("fence")})},
  };
});
const {watchLeftoverWater} = await import("./leftover-water.ts");

const slab = "minecraft:oak_slab", fence = "minecraft:oak_fence", water = "minecraft:water";
/** Run a command on slabs at x 0 to 2, the first two waterlogged. `after`: what Bedrock leaves at each x. */
function run(command: string, after: string[], applied = true, waterlogged = false) {
  const settle = watchLeftoverWater("overworld", [0, 0, 0], command, waterlogged);
  after.forEach((id, x) => { blocks.set(`${x} 0 0`, id); if (id === water) wet.delete(`${x} 0 0`); });
  const count = settle?.(applied);
  return {count, blocks: [0, 1, 2].map(x => typeAt(`${x} 0 0`).slice(10) + (wet.has(`${x} 0 0`) ? "+" : ""))};
}
beforeEach(() => {
  blocks.clear(); wet.clear(); queries = 0;
  for (const x of [0, 1, 2]) blocks.set(`${x} 0 0`, slab);
  for (const x of [0, 1]) wet.add(`${x} 0 0`);
});

it("removes the water that Bedrock leaves (#2262)", () => {
  expect(run("fill 0 0 0 2 0 0 air", [water, water, "minecraft:air"])).toEqual({count: 0, blocks: ["air", "air", "air"]});
});

it("dries the blocks that can hold water, and counts those that Bedrock did not change", () => {
  expect(run(`fill 0 0 0 2 0 0 ${fence}`, [fence, fence, fence])).toEqual({count: 0, blocks: ["oak_fence", "oak_fence", "oak_fence"]});
  for (const x of [0, 1]) wet.add(`${x} 0 0`);
  expect(run(`fill 0 0 0 2 0 0 ${fence}`, [], false)).toEqual({count: 2, blocks: ["oak_fence", "oak_fence", "oak_fence"]});
  wet.add("0 0 0");
  expect(run(`setblock ~ ~ ~ ${fence}`, [], false)).toMatchObject({count: 1, blocks: ["oak_fence", "oak_fence", "oak_fence"]});
});

it("only touches what the filter selects", () => {
  blocks.set("1 0 0", fence);
  blocks.set("2 0 0", water);
  expect(run(`fill 0 0 0 2 0 0 air replace ${slab}`, [water])).toEqual({count: 0, blocks: ["air", "oak_fence+", "water"]});
  blocks.set("0 0 0", slab); wet.add("0 0 0");
  expect(run(`fill 0 0 0 2 0 0 ${slab} replace ${slab}`, [], false)).toEqual({count: 1, blocks: ["oak_slab", "oak_fence+", "water"]});
});

it("does not look for water that cannot stay", () => {
  for (const command of ["setblock 0 0 0 stone", "fill 0 0 0 2 0 0 oak_fence keep", "fill 0 0 0 2 0 0 air replace stone", "fill 0 0 0 2 0 0 air replace water", "setblock 0 0 0 water", "clone 0 0 0 0 0 0 1 0 0", "say setblock 0 0 0 air"]) {
    expect(watchLeftoverWater("overworld", [0, 0, 0], command, false), command).toBeUndefined();
  }
  expect(watchLeftoverWater("overworld", [0, 0, 0], `setblock 0 0 0 ${slab}`, true)).toBeUndefined();
  expect(queries).toBe(0);
});

it("empties the inside of hollow and leaves that of outline", () => {
  const cube = (id: string, inside: string) => { for (const x of [0, 1, 2]) for (const y of [0, 1, 2]) for (const z of [0, 1, 2]) blocks.set(`${x} ${y} ${z}`, x === 1 && y === 1 && z === 1 ? inside : id); };
  for (const wets of [false, true]) {
    const settle = watchLeftoverWater("overworld", [0, 0, 0], `fill 0 0 0 2 2 2 ${fence} hollow`, wets)!;
    cube(fence, water); wet.clear(); wet.add("0 0 0");
    settle(true);
    expect([typeAt("1 1 1"), wet.has("0 0 0")]).toEqual(["minecraft:air", wets]);
  }
  const settle = watchLeftoverWater("overworld", [0, 0, 0], `fill 0 0 0 2 2 2 ${slab} outline`, false)!;
  cube(slab, slab); wet.add("0 0 0").add("1 1 1");
  settle(true);
  expect([...wet]).toEqual(["1 1 1"]);
});

it("removes many water sources with a second fill", () => {
  const settle = watchLeftoverWater("overworld", [0, 0, 0], "fill 0 0 0 99 0 0 air", false)!;
  for (let x = 0; x < 100; x++) blocks.set(`${x} 0 0`, water);
  expect(settle(true)).toBe(0);
  expect(commands).toEqual(["fill 0 0 0 99 0 0 air"]);
});
