import { beforeEach, expect, it, vi } from "vitest";

type Listener = (event: unknown) => void;
const fake = vi.hoisted(() => {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const signals = (phase: string) => new Proxy({}, {get: (_, name) => ({
    subscribe: (listener: (event: unknown) => void) => { listeners.set(`${phase}.${String(name)}`, [...listeners.get(`${phase}.${String(name)}`) ?? [], listener]); },
  })});
  return {listeners, later: [] as (() => void)[], afterEvents: signals("after"), beforeEvents: signals("before"), blockType: "minecraft:oak_sign"};
});
vi.mock("@minecraft/server", () => ({
  system: {currentTick: 0, run: (callback: () => void) => fake.later.push(callback)},
  world: {afterEvents: fake.afterEvents, beforeEvents: fake.beforeEvents, getDimension: () => ({getBlock: () => ({typeId: fake.blockType})})},
  EquipmentSlot: {}, EntityHealCause: {TotemOfUndying: "TotemOfUndying"}, EntityDamageCause: {entityAttack: "entityAttack"}, GameMode: {Survival: "Survival", Adventure: "Adventure"},
}));
vi.mock("./interaction.ts", () => ({recordInteraction: vi.fn()}));
vi.mock("./item-nbt.ts", () => ({predicateComponents: () => undefined}));
vi.mock("@je2be/core/host", async original => ({...await original<typeof import("@je2be/core/host")>(),
  advancementGrants: vi.fn(() => [])}));
import { advancementGrants, signClickKey, type SignClicks } from "@je2be/core/host";
import { serializeCommandIR } from "@je2be/core";
import { registerAdvancementTriggers } from "./advancement-triggers.ts";
import type { RuntimeSession } from "./host.ts";
import { registerScoreCriteria } from "./score-criteria.ts";
import { registerSignClicks, setSignClickRegistry, SignClickRegistry } from "./sign-clicks.ts";
import { StartupQueue } from "./startup-queue.ts";

let session: RuntimeSession | undefined, queue: StartupQueue;
const queueScoreEvent = vi.fn(), halt = vi.fn(), execute = vi.fn(() => ({status: "executed", projection: {ok: true}, core: {success: true, result: 1}}));
const fire = (name: string, event: unknown) => { for (const listener of fake.listeners.get(name) as Listener[]) listener(event); };
const runLater = () => { for (const callback of fake.later.splice(0)) callback(); };
const start = () => { session = {state: {advancements: {crafts: new Map()}, scores: {eventCriteria: new Map()}}, queueScoreEvent, halt, execute, isConsistent: true} as unknown as RuntimeSession; queue.open(); };
const events = () => vi.mocked(advancementGrants).mock.calls.map(([, event]) => event);
const being = (id: string, typeId: string) => ({id, typeId, name: id, isValid: true, isSneaking: false, location: {x: 0, y: 0, z: 0}, dimension: {id: "minecraft:overworld"},
  getTags: () => [], getRotation: () => ({x: 0, y: 0}), getComponent: (_: string): unknown => undefined});

beforeEach(() => {
  session = undefined;
  queue = new StartupQueue();
  fake.listeners.clear();
  fake.later.length = 0;
  vi.clearAllMocks();
  registerAdvancementTriggers(() => session, queue);
  registerScoreCriteria(() => session, queue, [["minecraft:tuff_bricks", [["minecraft:tuff_bricks"]]]], [["snow", "snow_block"]]);
  registerSignClicks(() => session, queue);
});

it("keeps a kill whose victim is gone when the session starts", () => {
  const player = being("Alice", "minecraft:player"), victim = being("zombie", "minecraft:zombie");
  fire("after.entityDie", {deadEntity: victim, damageSource: {damagingEntity: player}});
  Object.defineProperty(victim, "location", {get: () => { throw Error("invalid entity"); }});
  victim.isValid = false;
  start();
  expect(events()).toEqual([expect.objectContaining({trigger: "player_killed_entity", entity: expect.objectContaining({id: "zombie"})})]);
  expect(halt).not.toHaveBeenCalled();
});

it("drops an advancement event of a player who left without halting the runtime", () => {
  const player = being("Alice", "minecraft:player"), target = being("pig", "minecraft:pig");
  fire("after.itemCompleteUse", {source: player, itemStack: {typeId: "minecraft:apple", amount: 1, maxAmount: 64}});
  fire("after.playerInteractWithEntity", {player, target});
  player.isValid = false;
  start();
  expect(events()).toEqual([]);
  expect(halt).not.toHaveBeenCalled();
});

it("replays every inventory change of the startup from the inventory at the start of the session", () => {
  const stack = (typeId: string) => ({typeId, amount: 1, maxAmount: 64});
  let held = stack("minecraft:stone");
  const player = {...being("Alice", "minecraft:player"),
    getComponent: (id: string) => id === "minecraft:inventory" ? {container: {size: 1, getItem: () => held}} : undefined};
  fire("after.playerInventoryItemChange", {player, slot: 0, beforeItemStack: undefined, itemStack: held});
  runLater();
  const before = held;
  held = stack("minecraft:dirt");
  fire("after.playerInventoryItemChange", {player, slot: 0, beforeItemStack: before, itemStack: held});
  runLater();
  expect(events()).toEqual([]);
  start();
  expect(events()).toMatchObject([
    {trigger: "inventory_changed", item: {id: "minecraft:stone"}}, {trigger: "inventory_changed", item: {id: "minecraft:dirt"}},
  ]);
  fire("after.playerInventoryItemChange", {player, slot: 0, beforeItemStack: held, itemStack: held});
  runLater();
  expect(events()).toHaveLength(3);
});

it("keeps score events", () => {
  fire("after.playerLeave", {playerId: "a", playerName: "Alice"});
  expect(queueScoreEvent).not.toHaveBeenCalled();
  start();
  expect(queueScoreEvent).toHaveBeenCalledExactlyOnceWith("Alice", ["minecraft.custom:minecraft.leave_game"]);
});

it("counts a block mined with the right tool in survival mode, also during the startup (#1425)", () => {
  const mine = (id: string, tool: string | undefined, mode = "Survival") => fire("after.playerBreakBlock", {
    player: {...being("Alice", "minecraft:player"), getGameMode: () => mode}, itemStackBeforeBreak: tool && {typeId: tool},
    brokenBlockPermutation: {type: {id}, getAllStates: () => ({})}});
  const pickaxe = "minecraft:wooden_pickaxe";
  mine("minecraft:tuff_bricks", pickaxe);
  expect(queueScoreEvent).not.toHaveBeenCalled();
  start();
  mine("minecraft:tuff_bricks", pickaxe, "Adventure");
  mine("minecraft:tuff_bricks", pickaxe, "Creative");
  mine("minecraft:tuff_bricks", undefined);
  mine("minecraft:tuff", pickaxe);
  const used = "minecraft.used:minecraft.wooden_pickaxe", mined = "minecraft.mined:minecraft.tuff_bricks";
  expect(queueScoreEvent.mock.calls).toEqual([["Alice", [used, mined]], ["Alice", [used, mined]], ["Alice", [used]]]);
});

it("counts the uses of an item, also during the startup (#2054)", () => {
  const player = {...being("Alice", "minecraft:player"), getComponent: () => ({getEquipment: () => ({typeId: "minecraft:iron_sword"})})}, pig = being("pig", "minecraft:pig");
  const stack = (id: string, amount = 1) => ({typeId: `minecraft:${id}`, amount, getComponent: () => undefined});
  const use = (id: string) => fire("after.itemUse", {source: player, itemStack: stack(id)});
  const click = (id: string, block: string, after?: unknown) => fire("after.playerInteractWithBlock", {player, block: {x: 0, y: 0, z: 0, typeId: `minecraft:${block}`}, beforeItemStack: stack(id), itemStack: after});
  const hurt = (hits: boolean) => {
    const event = {hurtEntity: pig, damageSource: {cause: "entityAttack", damagingEntity: player}};
    fire("before.entityHurt", event);
    if (hits) fire("after.entityHitEntity", {damagingEntity: player, hitEntity: pig});
    fire("after.entityHurt", event);
  };
  const counted = () => queueScoreEvent.mock.calls.splice(0).map(([holder, criteria]) => `${holder} ${criteria}`.replaceAll("minecraft.", ""));
  use("egg");
  expect(counted()).toEqual([]);
  start();
  expect(counted()).toEqual(["Alice used:egg"]);
  use("apple");
  use("goat_horn");
  use("goat_horn");
  fire("after.itemCompleteUse", {source: player, itemStack: stack("apple")});
  fire("after.itemReleaseUse", {source: player, itemStack: stack("bow"), useDuration: 71_998});
  fire("after.itemReleaseUse", {source: player, itemStack: stack("bow"), useDuration: 71_990});
  expect(counted()).toEqual(["Alice used:goat_horn", "Alice used:apple", "Alice used:bow"]);
  // Bedrock names the block of snow like Java's thin layer.
  click("snow", "stone");
  click("music_disc_cat", "jukebox");
  click("stone", "chest", stack("stone"));
  fire("after.playerPlaceBlock", {player});
  click("stone", "chest");
  expect(counted()).toEqual(["Alice used:snow_block", "Alice used:stone"]);
  hurt(true);
  // A command hurts without a hit.
  hurt(false);
  expect(counted()).toEqual(["Alice used:iron_sword"]);
});

it("cancels a click on a converted sign and runs it when the session starts", () => {
  const position = [1, 2, 3] as const;
  const ir = {source: "say clicked", context: [], command: {name: "say", nodes: []}};
  const line = {command: serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir})};
  const clicks: SignClicks = {id: fake.blockType, front: [line], back: [line], yaw: 0, center: [0.5, 0.5]};
  setSignClickRegistry(new SignClickRegistry([[signClickKey("minecraft:overworld", position), clicks]], [], () => {}));
  const event = {isFirstEvent: true, cancel: false, player: being("Alice", "minecraft:player"),
    block: {x: 1, y: 2, z: 3, location: {x: 1, y: 2, z: 3}, typeId: fake.blockType, permutation: {getAllStates: () => ({})}, dimension: {id: "minecraft:overworld"}}};
  fire("before.playerInteractWithBlock", event);
  expect(event.cancel).toBe(true);
  runLater();
  expect(execute).not.toHaveBeenCalled();
  start();
  expect(execute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({source: "say clicked"}), expect.objectContaining({executor: "Alice"}), undefined, {timeExpired: expect.any(Function)});
  setSignClickRegistry(undefined);
});

it("counts a wither once, at the fatal hit instead of the death that Bedrock reports later (#2053)", () => {
  start();
  const player = being("Alice", "minecraft:player");
  const wither = {...being("wither", "minecraft:wither"), getComponent: (id: string) => id === "minecraft:health" ? {currentValue: 0} : undefined};
  const damageSource = {cause: "entityAttack", damagingEntity: player};
  fire("after.entityHurt", {hurtEntity: wither, damageSource, damage: 1});
  const counted = [["Alice", ["totalKillCount", "minecraft.custom:minecraft.mob_kills"]], ["Alice", ["minecraft.killed:minecraft.wither"]]];
  expect(queueScoreEvent.mock.calls).toEqual(counted);
  fire("after.entityDie", {deadEntity: wither, damageSource});
  expect(queueScoreEvent.mock.calls).toEqual(counted);
  expect(events().filter(event => event.trigger === "player_killed_entity")).toHaveLength(1);
});
