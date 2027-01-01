// #1162: how a script can tell an entity that ended from one that was unloaded, and what is left of its scores.
import { ItemStack, ScoreboardIdentityType, system, world, type Dimension, type Entity, type ScoreboardIdentity } from "@minecraft/server";

const wait = (ticks: number) => new Promise<void>(resolve => system.runTimeout(resolve, ticks));
const until = async (test: () => boolean, limit: number) => { for (let i = 0; i < limit && !test(); i++) await wait(1); };
const out = (row: object) => console.log(`END_ROW ${JSON.stringify(row)}`);
const dim = () => world.getDimension("overworld");
const found = (id: string) => { try { return world.getEntity(id) !== undefined; } catch { return "throws"; } };

type Seen = { tick: number; during: boolean; loadedThen: boolean | string; at: string; health: number | null; died?: number; next?: { tick: number; loaded: boolean; found: boolean | string }; after?: number };
const seen = new Map<string, Seen>();
/** Every removal of an entity with the place where it happened. `seen` keeps only the last one. */
type Removal = { tick: number; at: string; loaded: boolean | string; block: string };
const removals = new Map<string, Removal[]>();
const blockAt = (dimension: Dimension, at: { x: number; y: number; z: number }) => { try { return dimension.getBlock(at)?.typeId ?? "none"; } catch (error) { return String(error); } };
const deaths = new Map<string, number>();
let commanding = false;
world.beforeEvents.entityRemove.subscribe(({ removedEntity: entity }) => {
  const { id, dimension, location } = entity, at = { x: location.x, y: 0, z: location.z };
  let loadedThen: boolean | string;
  try { loadedThen = dimension.isChunkLoaded(at); } catch (error) { loadedThen = String(error); }
  let health: number | null = null;
  try { health = entity.getComponent("minecraft:health")?.currentValue ?? null; } catch { /* no component */ }
  const row: Seen = { tick: system.currentTick, during: commanding, loadedThen, at: `${dimension.id} ${Math.floor(location.x)} ${Math.floor(location.z)}`, health };
  if (deaths.has(id)) row.died = deaths.get(id)!;
  seen.set(id, row);
  const removal = { tick: row.tick, at: `${dimension.id} ${location.x.toFixed(2)} ${location.y.toFixed(2)} ${location.z.toFixed(2)}`, loaded: loadedThen, block: blockAt(dimension, location) };
  removals.set(id, [...removals.get(id) ?? [], removal]);
  system.run(() => { row.next = { tick: system.currentTick, loaded: dimension.isChunkLoaded(at), found: found(id) }; });
});
world.afterEvents.entityRemove.subscribe(({ removedEntityId }) => { const row = seen.get(removedEntityId); if (row) row.after = system.currentTick; });
world.afterEvents.entityDie.subscribe(({ deadEntity }) => { deaths.set(deadEntity.id, system.currentTick); });

const objective = () => world.scoreboard.getObjective("probe") ?? world.scoreboard.addObjective("probe", "probe");
const participants = () => objective().getParticipants().length;

const kinds = ["armor_stand", "cow", "zombie", "slime", "bat", "minecart", "boat", "ender_crystal", "tnt", "arrow", "xp_orb", "item"];
const spawn = (kind: string, x: number, z: number, dimension: Dimension = dim()): Entity => {
  const entity = kind === "item" ? dimension.spawnItem(new ItemStack("minecraft:stick"), { x, y: -58, z }) : dimension.spawnEntity(`minecraft:${kind}`, { x, y: -58, z });
  try { entity.clearVelocity(); } catch { /* no movement */ }
  return entity;
};
const ways: Record<string, (entity: Entity) => void> = {
  "kill command": entity => { entity.runCommand("kill @s"); },
  "kill()": entity => { entity.kill(); },
  "remove()": entity => { entity.remove(); },
};
/** Ticks from the end of the command to the events, and whether the score identity can still be removed. */
async function ended(kind: string, way: string, x: number, z: number) {
  const entity = spawn(kind, x, z), { id } = entity;
  await wait(3);
  if (!entity.isValid) { out({ kind: "ended", type: kind, way, gone: true }); return; }
  objective().setScore(entity, 7);
  const identity: ScoreboardIdentity = entity.scoreboardIdentity!, start = system.currentTick;
  commanding = true;
  try { ways[way]!(entity); } catch (error) { out({ kind: "ended", type: kind, way, error: String(error) }); } finally { commanding = false; }
  const validAfter = entity.isValid;
  await until(() => seen.get(id)?.after !== undefined && seen.get(id)?.next !== undefined, 60);
  const row = seen.get(id);
  const has = (test: () => unknown) => { try { return test(); } catch (error) { return String(error); } };
  const kept = has(() => objective().hasParticipant(identity)), score = has(() => objective().getScore(identity)), type = has(() => identity.type === ScoreboardIdentityType.Entity);
  const removed = has(() => objective().removeParticipant(identity)), left = has(() => objective().hasParticipant(identity));
  out({ kind: "ended", type: kind, way, validAfter, during: row?.during, before: row && row.tick - start, after: row?.after !== undefined ? row.after - start : null, died: row?.died !== undefined ? row.died - start : null,
    health: row?.health, loadedThen: row?.loadedThen, next: row?.next && { ...row.next, tick: row.next.tick - start }, identity: { kept, score, type, removed, left } });
}

/** One entity in each of the 100 chunks of a ticking area that is removed, 3 times. */
async function unloaded(type: string, site: number) {
  const from = 1008 + site * 320, name = `end${site}`, tally: Record<string, number> = {};
  const count = (key: string) => { tally[key] = (tally[key] ?? 0) + 1; };
  const spots = Array.from({ length: 100 }, (_, i) => ({ x: from + (i % 10) * 16 + 8.5, z: 1016.5 + Math.floor(i / 10) * 16 }));
  const add = () => { dim().runCommand(`tickingarea add ${from} 0 1008 ${from + 144} 0 1152 ${name}`); };
  add();
  await until(() => spots.every(({ x, z }) => dim().isChunkLoaded({ x, y: 0, z })), 400);
  const ids = spots.map(({ x, z }) => { const entity = spawn(type, x, z); objective().setScore(entity, 7); return entity.id; });
  await wait(5);
  for (let round = 0; round < 3; round++) {
    // The last round loads the chunks again at once.
    for (const id of ids) seen.delete(id);
    dim().runCommand(`tickingarea remove ${name}`);
    if (round === 2) { await until(() => ids.some(id => seen.has(id)), 200); add(); }
    else await until(() => ids.every(id => seen.get(id)?.next), 200);
    await wait(5);
    for (const id of ids) {
      const row = seen.get(id);
      count(`round ${round}: ${row ? `then ${row.loadedThen}, next loaded ${row.next?.loaded} found ${row.next?.found}` : "no event"}`);
    }
    if (round < 2) add();
    await until(() => ids.every(id => found(id) === true), 200);
const back = ids.filter(id => found(id) === true), scores = back.map(id => scoreOf(id));
    count(`round ${round}: back ${back.length}, scores ${scores.filter(score => score === 7).length}`);
    for (const score of scores) if (score !== 7) count(`round ${round}: score ${score}`);
    for (const [i, id] of ids.entries()) if (found(id) !== true) count(`round ${round}: missing, chunk loaded ${dim().isChunkLoaded({ x: spots[i]!.x, y: 0, z: spots[i]!.z })}`);
  }
  for (const id of ids) if (found(id) === true) world.getEntity(id)!.remove();
  dim().runCommand(`tickingarea remove ${name}`);
  out({ kind: "unloaded", type, tally });
}

const scoreOf = (id: string) => { try { return objective().getScore(world.getEntity(id)!) ?? null; } catch (error) { return String(error); } };
/**
 * An empty stone box around the target. The world has a random seed, and the terrain of the nether is generated from it:
 * an item that lands in lava is gone within the 20 ticks (#2125).
 */
function box({ x, z }: { x: number; z: number }) {
  const { successCount } = world.getDimension("nether").runCommand(`fill ${x - 3} 98 ${z - 3} ${x + 3} 104 ${z + 3} stone hollow`);
  if (!successCount) throw new Error(`no box at ${x} ${z}`);
}
/** A move to another dimension. */
async function moved(kind: string, way: string, x: number, to = { x: 8, z: 8 }) {
  const entity = spawn(kind, x, 40.5), { id } = entity;
  objective().setScore(entity, 7);
  await wait(2);
  const start = system.currentTick, nether = world.getDimension("nether"), target = { x: to.x, y: 100, z: to.z };
  const before = removals.get(id)?.length ?? 0, arrival = { loaded: nether.isChunkLoaded(target), block: blockAt(nether, target) };
  if (way === "command") entity.runCommand(`execute in nether run tp @s ${to.x} 100 ${to.z}`);
  else entity.teleport(target, { dimension: nether });
  const now = { event: seen.has(id), loadedThen: seen.get(id)?.loadedThen, at: seen.get(id)?.at, valid: entity.isValid, found: found(id) };
  await wait(20);
  const row = seen.get(id);
  // The first removal is the move itself. One after it tells where and why the entity is gone.
  const gone = (removals.get(id) ?? []).slice(before + 1).map(removal => ({ ...removal, tick: removal.tick - start }));
  out({ kind: "dimension", type: kind, way, arrival, gone, now, score: scoreOf(id), valid: entity.isValid, found: found(id), before: row ? row.tick - start : null, next: row?.next && { ...row.next, tick: row.next.tick - start } });
}

system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
  if (id !== "probe:end") return;
  (async () => {
    world.gameRules.doMobSpawning = false;
    dim().runCommand("tickingarea add 0 0 0 63 0 63 near");
    world.getDimension("nether").runCommand("tickingarea add 0 0 0 15 0 15 other");
    await until(() => dim().isChunkLoaded({ x: 60, y: 0, z: 60 }) && world.getDimension("nether").isChunkLoaded({ x: 8, y: 0, z: 8 }), 400);
    const first = participants();
    await Promise.all(Object.keys(ways).flatMap((way, i) => kinds.map((kind, j) => ended(kind, way, 4.5 + j * 4, 6.5 + i * 8))));
    out({ kind: "participants", first, last: participants() });
    box({ x: 8, z: 8 });
    for (const [i, kind] of ["cow", "armor_stand", "item"].entries()) for (const [j, way] of ["command", "teleport()"].entries()) await moved(kind, way, 6.5 + i * 12 + j * 6);
    // Nothing is loaded at these coordinates in the dimension that it leaves.
    world.getDimension("nether").runCommand("tickingarea add 608 0 608 623 0 623 other_far");
    await until(() => world.getDimension("nether").isChunkLoaded({ x: 616, y: 0, z: 616 }), 400);
    box({ x: 616, z: 616 });
    for (const [i, kind] of ["cow", "armor_stand", "item"].entries()) await moved(kind, "far", 6.5 + i * 12, { x: 616, z: 616 });
    await Promise.all([unloaded("armor_stand", 0), unloaded("cow", 1), unloaded("item", 2)]);
    console.log("END_DONE");
  })().catch(error => console.log(`END_ERROR ${error} ${error?.stack}`));
});
