import { beforeEach, expect, it, vi } from "vitest";

type Listener = (event: unknown) => void;
const fake = vi.hoisted(() => {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const signals = (phase: string) => new Proxy({}, {get: (_, name) => ({
    subscribe: (listener: (event: unknown) => void) => { listeners.set(`${phase}.${String(name)}`, [...listeners.get(`${phase}.${String(name)}`) ?? [], listener]); },
  })});
  return {listeners, afterEvents: signals("after"), beforeEvents: signals("before"), blocks: new Map<string, string>(), large: false, components: undefined as unknown};
});
vi.mock("@minecraft/server", () => ({
  system: {run: () => {}}, EquipmentSlot: {},
  world: {afterEvents: fake.afterEvents, beforeEvents: fake.beforeEvents, getDimension: () => ({getBlock: ({x, y, z}: {x: number; y: number; z: number}) => blockAt(x, y, z)})},
}));
vi.mock("./item-nbt.ts", () => ({predicateComponents: () => fake.components, storedItemComponents: () => fake.components}));
vi.mock("./native.ts", () => ({bedrockDimension: (id: string) => id}));
import { containerLockKey, lockTest, nbt, normalizeLock, serializeStorage, type ContainerLock, type ContainerLockTable } from "@je2be/core/host";
import { parseSnbt } from "../../core/src/command/snbt.ts";
import { containerLock, ContainerLockRegistry, registerContainerLocks, setContainerLock, setContainerLockRegistry, sweepContainerLocks, trackLockedBlocks } from "./container-locks.ts";
import { setVersionRules } from "./version-rules.ts";
import type { Block } from "@minecraft/server";
import java from "../../../poc/container-lock/results.java.1.21.1.json" with { type: "json" };

const blockAt = (x: number, y: number, z: number) => {
  const typeId = fake.blocks.get(`${x} ${y} ${z}`);
  return typeId === undefined ? undefined : {typeId, location: {x, y, z}, dimension: {id: "minecraft:overworld"},
    getComponent: () => ({container: {size: fake.large ? 54 : 27}})};
};
const block = (x: number) => blockAt(x, 0, 0) as unknown as Block;
const key = (x: number) => containerLockKey("minecraft:overworld", [x, 0, 0]);
const lock = (snbt: string, more: Partial<ContainerLock> = {}): ContainerLock =>
  ({id: "minecraft:barrel", lock: serializeStorage(normalizeLock(parseSnbt(snbt), false)!), ...more});
/** The NBT of a container after a command wrote its lock. */
const written = (value: string, name = "lock") => nbt.compound({[name]: parseSnbt(value)});
const itemIds = new Map([["minecraft:barrier", "minecraft:barrier"], ["minecraft:stick", "minecraft:stick"]]);
const saved = new Map<string, string>();
const save = (id: string, value: string | undefined) => { if (value === undefined) saved.delete(id); else saved.set(id, value); };
let registry: ContainerLockRegistry;
const use = (table: ContainerLockTable) => setContainerLockRegistry(registry = new ContainerLockRegistry(table, [], save));
const fire = (name: string, event: unknown) => { for (const listener of fake.listeners.get(name) as Listener[]) listener(event); };
const stack = (typeId: string, amount = 1, nameTag?: string) => ({typeId, amount, nameTag});
/** Whether a click on the block at x opens it. */
function opens(x: number, itemStack?: {typeId: string; amount: number}, isSneaking = false): boolean {
  const event = {block: block(x), player: {isSneaking}, itemStack, isFirstEvent: true, cancel: false};
  fire("before.playerInteractWithBlock", event);
  return !event.cancel;
}

beforeEach(() => {
  fake.listeners.clear();
  fake.blocks.clear();
  saved.clear();
  fake.large = false;
  setVersionRules({});
  fake.components = nbt.compound({});
  for (const x of [0, 1, 2, 3]) fake.blocks.set(`${x} 0 0`, "minecraft:barrel");
  registerContainerLocks(itemIds);
  use([[key(0), lock('{items:"minecraft:barrier"}')]]);
});

it("opens a locked container only with the key in the main hand", () => {
  expect(opens(0)).toBe(false);
  expect(opens(0, stack("minecraft:stick"))).toBe(false);
  expect(opens(0, stack("minecraft:barrier"))).toBe(true);
  expect(opens(1)).toBe(true);
});

it("keeps Java's sneaking rule: an item is used, an empty hand stays locked out", () => {
  expect(opens(0, stack("minecraft:stick"), true)).toBe(true);
  expect(opens(0, undefined, true)).toBe(false);
});

it("compares components, and lets any hand open an empty condition", () => {
  use([[key(0), lock("{predicates:{custom_data:{a:1}}}")], [key(1), lock("{}")], [key(2), lock("{items:[]}")]]);
  expect(opens(0, stack("minecraft:stick"))).toBe(false);
  fake.components = nbt.compound({"minecraft:custom_data": nbt.compound({a: nbt.int(1), b: nbt.int(2)})});
  expect(opens(0, stack("minecraft:stick"))).toBe(true);
  expect(opens(0)).toBe(false);
  expect(opens(1)).toBe(true);
  expect(opens(2)).toBe(false);
});

it("needs the keys of both halves of a large chest", () => {
  fake.large = true;
  use([[key(0), lock('{items:"minecraft:barrier"}', {partner: [1, 0, 0]})]]);
  expect([opens(0), opens(1), opens(1, stack("minecraft:barrier"))]).toEqual([false, false, true]);
  fake.large = false;
  expect([opens(0), opens(1)]).toEqual([false, true]);
});

it("stores changes per position and restores them over the converted locks", () => {
  setContainerLock(block(1), written('{items:"barrier"}'), false, itemIds)();
  setContainerLock(block(0), nbt.compound({}), false, itemIds)();
  expect(saved.get(`je2be:container_lock:${key(0)}`)).toBe("null");
  const restored = [...saved].map(([id, value]): [string, string] => [id.slice("je2be:container_lock:".length), value]);
  setContainerLockRegistry(new ContainerLockRegistry([[key(0), lock('{items:"minecraft:barrier"}')]], restored, save));
  expect([containerLock(block(0)), containerLock(block(1))]).toEqual([undefined, ["lock", nbt.compound({items: nbt.string("minecraft:barrier")})]]);
  setContainerLock(block(1), written('""'), false, itemIds)();
  expect(saved.has(`je2be:container_lock:${key(1)}`)).toBe(false);
});

it("rejects a condition it cannot compare without changing the lock", () => {
  for (const value of ["{components:{unbreakable:{}}}", '{items:"#minecraft:planks"}', '{items:"minecraft:unmapped"}']) {
    expect(() => setContainerLock(block(0), written(value), false, itemIds), value).toThrow("unsupported block NBT: lock condition");
  }
  expect(containerLock(block(0))).toBeDefined();
  expect(lockTest(normalizeLock(parseSnbt("{components:{custom_name:'{\"text\":\"x\"}'}}"), true)!, true)).toEqual({nameTag: "x"});
});

it("compares the text of the held item's custom name with a Lock of Java 1.21.1 and earlier (#1089)", () => {
  setVersionRules({locksByName: true});
  // The Bedrock name of each held item of the recorded clicks.
  const names: Record<string, string | undefined> = {
    "(no name)": undefined, '"x"': "x", '{"text":"x"}': "x", '["x"]': "x", '{"text":"x","color":"red"}': "§cx", '{"text":"","extra":[{"text":"x","bold":true}]}': "§lx", '"X"': "X", '"x "': "x ", '"Stick"': "Stick",
  };
  let compared = 0;
  for (const [name, stacks] of Object.entries<Record<string, boolean>>(java.opens)) {
    if (!name || name.includes("§")) continue;
    use([[key(0), {id: "minecraft:barrel", name}]]);
    expect(opens(0)).toBe(false);
    for (const [held, open] of Object.entries(stacks)) if (held in names) {
      expect(opens(0, stack("minecraft:stick", 1, names[held])), `${name}: ${held}`).toBe(open);
      compared++;
    }
  }
  expect(compared).toBe(11);
  use([[key(0), {id: "minecraft:barrel", name: "§cx"}]]);
  expect([opens(0, stack("minecraft:stick", 1, "§cx")), opens(0, stack("minecraft:stick", 1, "x"))]).toEqual([true, false]);
  // The name comes from item_name.
  use([[key(0), {id: "minecraft:barrel", name: "x"}]]);
  fake.components = nbt.compound({"minecraft:item_name": nbt.string("x")});
  expect(opens(0, stack("minecraft:stick", 1, "x"))).toBe(false);
});

it("reads and writes Lock instead of lock in a world before Java 1.21.2 (#1089)", () => {
  setVersionRules({locksByName: true});
  use([]);
  const write = (value: string, name = "Lock") => { setContainerLock(block(0), written(value, name), true, itemIds)(); return containerLock(block(0)); };
  expect(write('"a"')).toEqual(["Lock", nbt.string("a")]);
  expect(JSON.parse(saved.get(`je2be:container_lock:${key(0)}`)!)).toEqual({id: "minecraft:barrel", name: "a"});
  for (const none of ['""', "5", "{}"]) {
    write('"a"');
    expect(write(none), none).toBeUndefined();
  }
  expect(write('{items:"minecraft:barrier"}', "lock")).toBeUndefined();
  expect(opens(0)).toBe(true);
});

it("drops the lock of a container that is gone", () => {
  use([[key(0), lock("{count:2}")], [key(9), lock("{count:2}")]]);
  fake.blocks.set("0 0 0", "minecraft:air");
  sweepContainerLocks();
  // A position that is not loaded keeps its lock.
  expect([...registry.keys()]).toEqual([key(9)]);
});

it("keeps the lock while a furnace burns", () => {
  use([[key(0), lock("{count:2}", {id: "minecraft:furnace"})]]);
  fake.blocks.set("0 0 0", "minecraft:lit_furnace");
  sweepContainerLocks();
  expect([registry.size, opens(0)]).toEqual([1, false]);
});

it("follows delegated block writes as Java does", () => {
  const write = (command: string, change: () => void = () => {}) => { const settle = trackLockedBlocks("overworld", [0, 0, 0], command); change(); settle?.(); };
  write("setblock ~ ~ ~ barrel []");
  write("fill 1 0 0 3 0 0 barrel destroy");
  expect(registry.size).toBe(1);
  write("clone 0 0 0 1 0 0 2 0 0");
  expect([...registry.keys()]).toEqual([key(0), key(2)]);
  write("clone 1 0 0 1 0 0 2 0 0");
  expect([...registry.keys()]).toEqual([key(0)]);
  write("clone 0 0 0 0 0 0 1 0 0 replace move", () => fake.blocks.set("0 0 0", "minecraft:air"));
  expect([...registry.keys()]).toEqual([key(1)]);
  write("setblock 1 0 0 barrel [] destroy");
  expect(registry.size).toBe(0);
});
