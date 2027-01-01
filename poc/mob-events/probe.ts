// #1017: patrols, wandering traders, trial spawners and Nether portals on Bedrock.
import { GameMode, system, world, type Dimension, type Vector3 } from "@minecraft/server";
import { spawnSimulatedPlayer, type SimulatedPlayer } from "@minecraft/server-gametest";

const dim = () => world.getDimension("overworld");
const start = { x: 32.5, y: -60, z: 32.5 };
let player: SimulatedPlayer;
let spawned: Record<string, number> = {};
let changes: { to: string; fromPortal: boolean; toPortal: boolean }[] = [];
/** Where the cave spiders of this step came, to see which spawner made them. */
let spiderAt: [x: number, z: number][] = [];
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (!entity.isValid) return;
  spawned[entity.typeId] = (spawned[entity.typeId] ?? 0) + 1;
  if (entity.typeId === "minecraft:cave_spider") spiderAt.push([Math.floor(entity.location.x), Math.floor(entity.location.z)]);
});
// Who killed the villagers: without all of them the village is not the one that the test describes.
const deaths: string[] = [];
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (deadEntity.typeId === "minecraft:villager_v2") deaths.push(`${damageSource.cause} by ${damageSource.damagingEntity?.typeId ?? "nothing"}`);
});
const village = () => ({ villagers: dim().getEntities({ type: "minecraft:villager_v2" }).length, deaths });
const inPortal = (dimension: Dimension, at: Vector3) => dimension.getBlock(at)?.typeId === "minecraft:portal";
world.afterEvents.playerDimensionChange.subscribe(({ fromDimension, fromLocation, toDimension, toLocation }) => {
  changes.push({ to: toDimension.id, fromPortal: inPortal(fromDimension, fromLocation), toPortal: inPortal(toDimension, toLocation) });
});

const portal = { x: 10.5, y: -59, z: 8.5 };
/** Ticks until the player is in another dimension than `from`, or undefined after `limit`. */
async function leaves(from: string, limit: number): Promise<number | undefined> {
  for (let tick = 1; tick <= limit; tick++) {
    await system.waitTicks(1);
    if (player.dimension.id !== from) return tick;
  }
}

const ops: Record<string, (...args: string[]) => Promise<unknown>> = {
  async join() {
    player = spawnSimulatedPlayer({ ...start, dimension: dim() }, "Probe", GameMode.Survival);
    await system.waitTicks(20);
    player.addEffect("resistance", 1_000_000, { amplifier: 255 });
    dim().runCommand("difficulty normal");
    return village();
  },
  // Traders come to a village: a bell, and villagers with beds. It takes a while to form.
  async village(ticks) {
    const lines = ["gamerule dodaylightcycle false", "time set noon", "setblock 34 -60 34 bell"];
    for (const z of [30, 34, 38]) lines.push(`setblock 38 -60 ${z} bed`, `summon villager 36.5 -60 ${z}.5`);
    for (const line of lines) dim().runCommand(line);
    await system.waitTicks(Number(ticks));
    return { ...village(), counts: spawned };
  },
  async trader(ticks) {
    spawned = {};
    let tick = 0;
    for (; tick < Number(ticks) && !spawned["minecraft:wandering_trader"]; tick++) await system.waitTicks(1);
    return { tick, spawned: "minecraft:wandering_trader" in spawned, ...village(), counts: spawned };
  },
  // Still by day, when fewer monsters take the room. Counts the patrols since the last step too.
  async patrol(ticks) {
    let tick = 0;
    for (; tick < Number(ticks) && !spawned["minecraft:pillager"]; tick++) await system.waitTicks(1);
    return { tick, spawned: "minecraft:pillager" in spawned, counts: spawned };
  },
  // Cave spiders do not spawn on the surface by themselves.
  async near(x, z, ticks) {
    const block = dim().getBlock({ x: Number(x), y: -60, z: Number(z) })?.typeId;
    player.teleport({ x: Number(x) + 2.5, y: -60, z: Number(z) + 0.5 });
    spawned = {};
    spiderAt = [];
    await system.waitTicks(Number(ticks));
    return { block, spiders: spawned["minecraft:cave_spider"] ?? 0, spiderAt };
  },
  async portal(mode) {
    const o = dim(), nether = world.getDimension("nether");
    o.runCommand("fill 8 -60 8 12 -55 8 obsidian");
    o.runCommand('fill 9 -59 8 11 -56 8 portal ["portal_axis"="x"]');
    player.setGameMode(mode === "creative" ? GameMode.Creative : GameMode.Survival);
    const put = (at: Vector3, dimension = o) => player.teleport(at, { dimension });
    // Without loaded chunks on the other side, the event does not come at all.
    nether.runCommand("tickingarea add -32 0 -32 47 0 47 nether");
    for (let tick = 0; tick < 1200 && !nether.isChunkLoaded({ x: 1, y: 70, z: 1 }); tick++) await system.waitTicks(1);
    const loaded = nether.isChunkLoaded({ x: 1, y: 70, z: 1 });
    changes = [];
    put(portal);
    const ticks = await leaves(o.id, 300), reached = player.dimension.id;
    await system.waitTicks(100);
    const byPortal = [...changes];
    // The undo that a runtime could do: back into the portal, where the player stood.
    changes = [];
    put(portal);
    const again = await leaves(o.id, 200) ?? null;
    const byUndo = [...changes];
    // A command that teleports a player who stands in a portal, before the portal does.
    put(start);
    await system.waitTicks(100);
    changes = [];
    let teleported = "";
    if (mode !== "creative") {
      put(portal);
      await system.waitTicks(20);
      put({ x: 1, y: 70, z: 1 }, nether);
      await system.waitTicks(100);
      teleported = player.dimension.id;
    }
    const byTeleport = [...changes];
    put(start);
    await system.waitTicks(20);
    return { mode, loaded, ticks, reached, byPortal, again, byUndo, teleported, byTeleport };
  },
};
system.afterEvents.scriptEventReceive.subscribe(({ id, message }) => {
  if (id !== "probe:run") return;
  const [op, ...args] = message.split(" ");
  ops[op!]!(...args).then(row => console.warn("MOB_EVENTS " + JSON.stringify({ op, ...(row as object) })), error => console.warn("MOB_EVENTS " + JSON.stringify({ op, error: String(error) })));
});
