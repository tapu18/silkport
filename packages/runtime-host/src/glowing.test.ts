import { beforeEach, expect, it, vi } from "vitest";

type Listener = (event: any) => void;
const bedrock = vi.hoisted(() => ({entities: new Map<string, any>(), world: new Map<string, unknown>(), on: {} as Record<string, Listener>, later: [] as (() => void)[]}));
vi.mock("@minecraft/server", () => {
  const events = (phase: string) => new Proxy({}, {get: (_, name) => ({subscribe: (run: Listener) => {
    const key = `${phase}.${String(name)}`, before = bedrock.on[key];
    bedrock.on[key] = event => { before?.(event); run(event); };
  }})});
  return {
    EntityHealCause: {TotemOfUndying: "TotemOfUndying"}, EntityInitializationCause: {Born: "Born", Event: "Event", Transformed: "Transformed"},
    system: {currentTick: 0, run: (run: () => void) => { bedrock.later.push(run); }},
    world: {
      getEntity: (id: string) => bedrock.entities.get(id), getDimension: () => ({getEntities: () => [...bedrock.entities.values()]}),
      getDynamicProperty: (key: string) => bedrock.world.get(key), getDynamicPropertyIds: () => [...bedrock.world.keys()],
      setDynamicProperty: (key: string, value?: unknown) => { if (value === undefined) bedrock.world.delete(key); else bedrock.world.set(key, value); },
      beforeEvents: events("before"), afterEvents: events("after"),
    },
  };
});
vi.mock("./attributes.ts", () => ({ownBoost: () => false}));
vi.mock("./entity-nbt.ts", () => ({hasVirtualInvisibility: (entity: {virtual?: boolean}) => entity.virtual === true}));
const { system } = await import("@minecraft/server");
const { ageClock } = await import("./age-clock.ts");
const { anyGlowing, hasJavaEffect, readGlowing, tickGlowing, trackGlowing, writeGlowing } = await import("./glowing.ts");
const { trackSuccessors } = await import("./successors.ts");
const { setVersionRules } = await import("./version-rules.ts");
trackGlowing();
trackSuccessors();

const property = "je2be:glowing";
const mob = (id: string, kept = new Map<string, unknown>()) => {
  const entity = {id, typeId: "minecraft:cow", isValid: true, kept, location: {x: 0, y: 0, z: 0}, dimension: {id: "minecraft:overworld", isChunkLoaded: () => false},
    getDynamicProperty: (key: string) => kept.get(key), setDynamicProperty: (key: string, value: unknown) => { if (value === undefined) kept.delete(key); else kept.set(key, value); }};
  bedrock.entities.set(id, entity);
  return entity;
};
const tick = (count = 1) => { for (let i = 0; i < count; i++) { ageClock.tick++; tickGlowing(); } };
const leave = (entity: ReturnType<typeof mob>) => {
  bedrock.on["before.entityRemove"]!({removedEntity: entity});
  bedrock.entities.delete(entity.id);
  bedrock.on["after.entityRemove"]!({removedEntityId: entity.id});
};
const layer = (duration: number, amplifier = 0) => ({amplifier, duration, visible: true});
beforeEach(() => { (system as {currentTick: number}).currentTick++; for (const id of [...bedrock.entities.keys()]) writeGlowing(id, []); tick(); bedrock.entities.clear(); bedrock.world.clear(); });

it("runs down with the runtime's ticks, and leaves nothing behind when it is over (#2204)", () => {
  const cow = mob("a");
  writeGlowing("a", [layer(20, 2), layer(60)]);
  expect(cow.kept.size).toBe(0);
  tick();
  expect(cow.kept.get(property)).toBe("[[2,19,true],[0,59,true]]");
  tick(18);
  expect(readGlowing("a")).toEqual([layer(1, 2), layer(41)]);
  tick();
  expect(readGlowing("a")).toEqual([layer(40)]);
  tick(40);
  expect([readGlowing("a"), anyGlowing(), cow.kept.size]).toEqual([[], false, 0]);
});

it("continues on an entity that comes back, without the time in between (#2204)", () => {
  const cow = mob("a");
  writeGlowing("a", [layer(600), layer(-1)]);
  tick(50);
  leave(cow);
  expect(anyGlowing()).toBe(false);
  tick(500);
  mob("a", cow.kept);
  bedrock.on["after.entityLoad"]!({entity: cow});
  expect(readGlowing("a")).toEqual([layer(550), layer(-1)]);
});

it("keeps the glow of an entity that only changed its dimension (#2204)", () => {
  const cow = mob("a");
  writeGlowing("a", [layer(600)]);
  bedrock.on["before.entityRemove"]!({removedEntity: cow});
  bedrock.on["after.entityRemove"]!({removedEntityId: "a"});
  tick(5);
  expect(readGlowing("a")).toEqual([layer(595)]);
});

it("ends with the death of a player and with milk, but not when the player joins (#2204)", () => {
  const player = mob("p"), spawn = (initialSpawn: boolean) => bedrock.on["after.playerSpawn"]!({player, initialSpawn});
  const drink = (typeId: string) => bedrock.on["after.itemCompleteUse"]!({source: player, itemStack: {typeId}});
  writeGlowing("p", [layer(-1)]);
  spawn(true); drink("minecraft:honey_bottle");
  expect(readGlowing("p")).toHaveLength(1);
  drink("minecraft:milk_bucket");
  expect(readGlowing("p")).toEqual([]);
  writeGlowing("p", [layer(-1)]);
  tick();
  spawn(false); tick();
  expect([readGlowing("p"), player.kept.size]).toEqual([[], 0]);
});

it("ends with a totem of undying, not with other healing (#2256)", () => {
  const cow = mob("a"), heal = (cause: string) => bedrock.on["before.entityHeal"]!({healedEntity: cow, healSource: {cause}});
  writeGlowing("a", [layer(-1)]);
  heal("Regeneration");
  expect(readGlowing("a")).toHaveLength(1);
  heal("TotemOfUndying");
  expect(readGlowing("a")).toEqual([]);
});

it("moves the acting effect to what the mob turned into, or split into (#2256)", () => {
  /** The glow of a mob that appears after one with two layers left. */
  const next = (from: string, to: string, cause: string, {x = 0, late = 0, dimension = "minecraft:overworld"} = {}) => {
    const before = Object.assign(mob("old"), {typeId: from}), after = Object.assign(mob("new"), {typeId: to, location: {x, y: 0, z: 0}});
    after.dimension.id = dimension;
    writeGlowing("old", [layer(100, 2), layer(600)]);
    writeGlowing("new", []);
    tick(10);
    bedrock.on["before.entityRemove"]!({removedEntity: before});
    (system as {currentTick: number}).currentTick += late;
    bedrock.on["after.entitySpawn"]!({entity: after, cause});
    bedrock.on["after.entityRemove"]!({removedEntityId: "old"});
    (system as {currentTick: number}).currentTick++;
    return readGlowing("new");
  };
  const moved = [layer(90, 2)];
  expect(next("minecraft:pig", "minecraft:zombie_pigman", "Transformed")).toEqual(moved);
  expect(next("minecraft:zombie", "minecraft:drowned", "Event")).toEqual(moved);
  expect(next("minecraft:slime", "minecraft:slime", "Born", {x: 0.5})).toEqual(moved);
  expect(next("minecraft:pig", "minecraft:zombie_pigman", "Transformed", {x: 0.5})).toEqual([]);
  expect(next("minecraft:pig", "minecraft:zombie_pigman", "Transformed", {late: 1})).toEqual([]);
  expect(next("minecraft:pig", "minecraft:zombie_pigman", "Transformed", {dimension: "minecraft:nether"})).toEqual([]);
  expect(next("minecraft:pig", "minecraft:pig", "Born")).toEqual([]);
  expect(next("minecraft:pig", "minecraft:zombie_pigman", "Spawned")).toEqual([]);
  // Java up to 1.21.1 (#2286).
  setVersionRules({changedMobsKeepLittle: true});
  try { expect(next("minecraft:pig", "minecraft:zombie_pigman", "Transformed")).toEqual([]); } finally { setVersionRules(undefined); }
});

it("continues on a player who comes back (#2204)", () => {
  const player = mob("p");
  writeGlowing("p", [layer(600)]);
  tick(5);
  bedrock.on["before.playerLeave"]!({player});
  leave(player);
  tick(100);
  bedrock.entities.set("p", player);
  bedrock.on["after.playerSpawn"]!({player, initialSpawn: true});
  expect(readGlowing("p")).toEqual([layer(595)]);
});

it("does not take Bedrock's stand-in for an armor stand's flag for an effect (#2204)", () => {
  const entity = (virtual: boolean, ...types: string[]) => ({virtual, getEffects: () => types.map(typeId => ({typeId}))}) as never;
  expect([entity(true, "invisibility"), entity(false, "minecraft:invisibility"), entity(true, "invisibility", "speed"), entity(false)].map(hasJavaEffect)).toEqual([false, true, true, false]);
});
