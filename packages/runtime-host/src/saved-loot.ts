import { world, type Block, type Container, type Vector3 } from "@minecraft/server";
import { containerLockKey, dimensionId, rollLoot, type Position, type RuntimeState } from "@je2be/core/host";
import { followWrite } from "./block-writes.ts";
import { attempt } from "./host-result.ts";
import { awaitsOtherHalf, nextHalves, singleContainer } from "./large-chests.ts";
import { bedrockDimension } from "./native.ts";

// Containers saved with a loot table of a data pack (#1132). Java fills them when something first touches them, and Bedrock
// has no such table. The pack fills each one once, as soon as its chunk is loaded and before the commands of that tick.

const prefix = "je2be:saved_loot:";
/** A tick that loads many chunks must not exceed the time of a script turn. */
const perTick = 32;
type Save = (key: string, value: string) => void;
interface Waiting { dimension: string; position: Position; table: string }

const pending = new Map<string, Waiting>();
let save: Save = () => {};

/** `filled` are the containers that this world has filled already. */
export function setSavedLoot(tables: Iterable<[string, string]>, filled: Iterable<string>, store: Save): void {
  const done = new Set(filled);
  save = store;
  pending.clear();
  for (const [key, table] of tables) {
    if (!done.has(key)) wait(key, table);
  }
}
function wait(key: string, table: string): void {
  const [dimension, ...at] = key.split(" ");
  pending.set(key, {dimension: bedrockDimension(dimension!), position: at.map(Number) as Position, table});
}
export function* storedSavedLoot(): Generator<string> {
  for (const id of world.getDynamicPropertyIds()) if (id.startsWith(prefix)) yield id.slice(prefix.length);
}
/** Stop holding the containers back, when the runtime stops. They are filled at the next start. */
export function releaseSavedLoot(): void { pending.clear(); }

const keyAt = (dimension: string, {x, y, z}: Vector3) => containerLockKey(dimensionId(dimension), [x, y, z]);
/** The table is not for the container anymore, also after a restart. */
function drop(key: string): void {
  if (pending.delete(key)) save(prefix + key, "1");
}
/** Whether the container still has its table. Java shows no `Items` then and ignores written ones (#1199). */
export const awaitsLoot = (block: Block): boolean => pending.size > 0 && pending.has(keyAt(block.dimension.id, block.location));
/** Another block or other contents are at the position now. */
export function forgetSavedLoot(dimension: string, at: Vector3): void { drop(keyAt(dimension, at)); }
/**
 * Follow the tables through a delegated block write (#1199). Call the result after the command. The table of a copy is not
 * stored: it is filled within a few ticks.
 */
export function trackSavedLoot(dimension: string, origin: Position | undefined, command: string): (() => void) | undefined {
  return followWrite<Waiting>({
    get size() { return pending.size; }, keys: () => pending.keys(), get: key => pending.get(key), drop, copy: (key, {table}) => { drop(key); wait(key, table); },
  }, dimension, origin, command);
}

function fill({dimension, position, table}: Waiting, block: Block, whole: Container, state: RuntimeState): string | undefined {
  // Java keeps a table for each half of a large chest (#2226).
  const container = singleContainer(whole, block);
  if (!container) return "cannot tell the halves of the large chest apart";
  const stacks = rollLoot(state, table, {dimension, position: position.map(n => n + 0.5) as Position, rotation: [0, 0], anchor: "feet"});
  if (typeof stacks === "string") return stacks;
  // A hopper may have put something in since. Java fills the container first and keeps both.
  const empty = container.emptySlotsCount === container.size;
  const result = state.host?.itemCommand?.({kind: empty ? "lootFill" : "lootInsert", dimension, position, stacks});
  return result?.success ? undefined : result?.error ?? "the host cannot write containers";
}

export function fillSavedLoot(state: RuntimeState): void {
  let left = perTick;
  for (const [key, waiting] of pending) {
    const [x, y, z] = waiting.position;
    const block = attempt(() => world.getDimension(waiting.dimension).getBlock({x, y, z}));
    if (!block.ok || !block.value) continue;
    const at = block.value, whole = at.getComponent("minecraft:inventory")?.container;
    if (whole && awaitsOtherHalf(whole, at)) continue;
    // Without a container, something replaced the block before its chunk was seen.
    const filled = attempt(() => whole && fill(waiting, at, whole, state));
    const problem = filled.ok ? filled.value : filled.error.message;
    if (problem) console.warn(`[je2be] loot table ${waiting.table} of the container at ${key}: ${problem}`);
    drop(key);
    if (!--left) return;
  }
}

/** A player who is faster than the start of the runtime must not find the container empty. */
export function registerSavedLoot(): void {
  const hold = (event: {block: Block; cancel: boolean}) => {
    if (!pending.size) return;
    if (awaitsLoot(event.block) || nextHalves(event.block).some(at => pending.has(keyAt(event.block.dimension.id, at)))) event.cancel = true;
  };
  world.beforeEvents.playerInteractWithBlock.subscribe(hold);
  world.beforeEvents.playerBreakBlock.subscribe(hold);
}
