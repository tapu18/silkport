import { beforeEach, expect, it, vi } from "vitest";

type Vector = {x: number; y: number; z: number};
const fake = vi.hoisted(() => ({players: new Map<string, any>()}));
vi.mock("@minecraft/server", () => ({
  GameMode: {Survival: "Survival", Creative: "Creative"},
  world: {getEntity: (id: string) => fake.players.get(id), getAllPlayers: () => [...fake.players.values()], getDimension: (id: string) => dimension(id)},
}));
const portal = {x: 10.5, y: 64, z: 8.5}, outside = {x: 20.5, y: 64, z: 8.5}, there = {x: 1, y: 70, z: 1};
const dimension = (id: string) => ({id, getBlock: ({x, y, z}: Vector) => ({typeId: id === "minecraft:overworld" && x === 10 && y >= 64 && y < 67 && z === 8 ? "minecraft:portal" : "minecraft:air"})});
const {keepMovedPlayers, returnFromNether, watchNetherPortals} = await import("./nether-portals.ts");
const {changeKeptRule, keptRule, restoreKeptRules, saveKeptRules} = await import("./kept-rules.ts");

const rule = "allow_entering_nether_using_portals";
function add(mode = "Survival") {
  const player = {
    id: "p", isValid: true, mode, health: 20, location: {...outside}, rotation: {x: 10, y: 20}, dimension: dimension("minecraft:overworld"), refuses: false,
    getGameMode() { return this.mode; }, getRotation() { return this.rotation; }, getComponent() { return {currentValue: this.health}; },
    tryTeleport(to: Vector, options: {dimension: ReturnType<typeof dimension>; rotation: {x: number; y: number}}) {
      if (this.refuses) return false;
      Object.assign(this, {location: to, dimension: options.dimension, rotation: options.rotation});
      return true;
    },
    take() { Object.assign(this, {location: {...there}, dimension: dimension("minecraft:nether")}); },
  };
  fake.players.set("p", player);
  return player;
}
/** Ticks without anything between them. */
const pass = (ticks: number) => { for (let i = 0; i < ticks; i++) { returnFromNether(); watchNetherPortals(); } };

beforeEach(() => {
  changeKeptRule(rule, 1);
  fake.players.clear();
  returnFromNether();
  changeKeptRule(rule, 0);
});

it("returns a player whom the portal took, to the same place and rotation, each time", () => {
  const player = add();
  for (let i = 0; i < 2; i++) {
    player.location = {...outside};
    pass(20);
    player.location = {...portal};
    pass(80);
    player.take();
    returnFromNether();
    expect(player).toMatchObject({dimension: {id: "minecraft:overworld"}, location: portal, rotation: {x: 10, y: 20}});
  }
});

it("counts the edge of the player's box, and one tick outside does not start over", () => {
  const player = add();
  pass(1);
  player.location = {...portal, x: 11.2};
  pass(50);
  player.location = {...outside};
  pass(1);
  player.location = {...portal, x: 11.2};
  pass(14);
  player.take();
  returnFromNether();
  expect(player.dimension.id).toBe("minecraft:overworld");
});

it.each([
  ["the rule is true", (player: ReturnType<typeof add>) => { changeKeptRule(rule, 1); player.take(); }],
  ["a command of the runtime moved the player", (player: ReturnType<typeof add>) => { player.take(); keepMovedPlayers(); }],
  ["the player died", (player: ReturnType<typeof add>) => { player.health = 0; pass(1); player.health = 20; player.take(); }],
  ["the player had left the portal", (player: ReturnType<typeof add>) => { player.location = {...outside}; pass(1); player.take(); }],
])("leaves a player in the Nether when %s", (_, move) => {
  const player = add();
  pass(1);
  player.location = {...portal};
  pass(80);
  move(player);
  pass(3);
  expect(player.dimension.id).toBe("minecraft:nether");
});

it("needs a long stay in survival mode only, unless the player was there before the watch began", () => {
  for (const [mode, before, end] of [["Survival", outside, "nether"], ["Creative", outside, "overworld"], ["Survival", portal, "overworld"]] as const) {
    fake.players.clear();
    pass(1);
    const player = add(mode);
    player.location = {...before};
    pass(1);
    player.location = {...portal};
    pass(5);
    player.take();
    returnFromNether();
    expect(player.dimension.id, `${mode} ${before.x}`).toBe(`minecraft:${end}`);
  }
});

it("tries again when Bedrock refuses the move", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const player = add();
  player.location = {...portal};
  pass(80);
  player.take();
  player.refuses = true;
  pass(3);
  expect(player.dimension.id).toBe("minecraft:nether");
  player.refuses = false;
  returnFromNether();
  expect(player.dimension.id).toBe("minecraft:overworld");
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});

it("saves changed rules only, and a saved value wins over the one of the converted world", () => {
  const stored = new Map<string, string>(), set = vi.fn((key: string, value: unknown) => { stored.set(key, value as string); });
  const properties = {get: (key: string) => stored.get(key), set} as unknown as Parameters<typeof saveKeptRules>[0];
  restoreKeptRules(properties, {[rule]: 0});
  expect([keptRule(rule), keptRule("max_block_modifications"), keptRule("pvp")]).toEqual([0, 32768, undefined]);
  saveKeptRules(properties);
  expect(set).not.toHaveBeenCalled();
  changeKeptRule(rule, 1);
  saveKeptRules(properties);
  saveKeptRules(properties);
  expect(set.mock.calls).toEqual([[`je2be:${rule}`, "1"]]);
  restoreKeptRules(properties, {[rule]: 0});
  expect(keptRule(rule)).toBe(1);
});
