import { BlockVolume, GameMode, ItemStack, system, world, type Block, type Container, type Entity, type Player, type Vector3 } from "@minecraft/server";
import type { ActionInput, ActionResult, BlockFace, BlockSpot, MoveRoute, PlayerAction, ProbeConfigs, SmokeClick, SmokeItem, SmokeStats, TickStages, WorkState } from "../../../bridge/src/probe-contract.ts";
import { entities } from "../data.js";
import { dispatchEntityInteraction, entityBox, isLockedFor, probeHooks, RuntimeSession, session } from "../main.js";
import { failureReason } from "./failure-reasons.ts";
import { entitiesShape, playing, tickProfiler } from "./tick-profile.ts";

declare const PROBE_CONFIG: ProbeConfigs["smoke-corpus"];
const {marker, ticks, player: playerName, clicks = 0, actions = [], sections, profile} = PROBE_CONFIG;
// A profile measures instead of the stage timing below (#1443).
const profiler = profile && tickProfiler(profile, ticks, sections);
// These measure the operations instead of the window (#1836).
const measuresPlay = profile === "play" || profile === "playSkip" || profile === "playSkipTimed";
let played = false;

const send = (...fields: (string | number)[]) => console.warn(marker + fields.join(" "));
type FailureCounts = Map<string, [events: number, lines: number]>;
// By function and code, and by code and reason (#1283).
const failures: FailureCounts = new Map(), reasons: FailureCounts = new Map(), seen = new Set<string>();
let phase = "startup", ids: ReadonlyMap<string, number> = new Map(), remaining = ticks, interval: number | undefined;
let ended = false, tickTag = false, repeated = false;
// What started and how long runTick took in the window (#1300).
const started = new Set<string>(), startedBy = {startup: 0, load: 0, tick: 0};
const runTicks: number[] = [], committedTicks: number[] = [];
let runStart = 0, maxBranches = 0;
// Real time and game ticks of the window, for its TPS (#1313).
let windowStart: {ms: number; tick: number} | undefined, windowEnd: {ms: number; tick: number} | undefined;
// Functions that first started during the clicks after the window.
let clickStarted: Set<string> | undefined;
// The runtime stopped, also after the window, and the action being watched (#1520).
let stopped = false;
let watching: {times: number[]; started: Set<string>; lines: Map<string, Set<string>>} | undefined;

const flush = () => {
  for (const [event, counts] of [["line", failures], ["reason", reasons]] as const) {
    for (const [key, [events, lines]] of counts) send(event, key, events, lines);
    counts.clear();
  }
};
/** Count one failure, and its line the first time. `line` is 0 for a function that failed as a whole. */
function count(counts: FailureCounts, key: string, fn: number, line: number): void {
  const entry = counts.get(key) ?? [0, 0];
  entry[0]++;
  const location = `${key} ${fn} ${line}`;
  if (line > 0 && !seen.has(location)) { seen.add(location); entry[1]++; }
  counts.set(key, entry);
}
const fn = (id: string) => `fn-${ids.get(id) ?? 0}`;

function completedAdvancements(): Set<string> {
  const result = new Set<string>(), state = session?.state.advancements;
  if (!state) return result;
  for (const [holder, progress] of state.progress) for (const id of progress.keys()) {
    if (state.matches(holder, {[id]: true})) result.add(holder + "\n" + id);
  }
  return result;
}

function tickTimes(times: readonly number[]): SmokeStats["runTick"] {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]! : null;
  return {ticks: sorted.length, median: at(0.5), p95: at(0.95), max: sorted.at(-1) ?? null, over50: sorted.filter(ms => ms > 50).length};
}

function stats(): SmokeStats {
  startedBy[phase as keyof typeof startedBy] = started.size;
  return {
    functions: ids.size, started: startedBy,
    advancements: {defined: session?.state.advancements.definitions.size ?? 0, completed: completedAdvancements().size},
    runTick: tickTimes(runTicks),
    withCommit: tickTimes(committedTicks),
    maxBranches,
    ...(windowStart && windowEnd && {window: {ms: windowEnd.ms - windowStart.ms, ticks: windowEnd.tick - windowStart.tick}}),
    stages: {...stages},
    hostByFunction: {...hostByFunction},
    blockNbtBlocks: {sum: nbtBlocksSum, max: nbtBlocksMax},
  };
}

function inventory(player: Player): SmokeItem[] {
  const container = player.getComponent("minecraft:inventory")?.container;
  const items: SmokeItem[] = [];
  for (let slot = 0; slot < (container?.size ?? 0); slot++) {
    const stack = container!.getItem(slot);
    if (!stack) continue;
    items.push({slot, item: stack.typeId, amount: stack.amount, canDestroy: stack.getCanDestroy().length,
      canPlaceOn: stack.getCanPlaceOn().length, named: stack.nameTag !== undefined, lore: stack.getLore().length > 0});
  }
  return items;
}

function close() {
  ended = true;
  windowEnd = {ms: Date.now(), tick: system.currentTick};
  flush();
  send("stats", JSON.stringify(stats()));
  const player = playerName === undefined ? undefined : world.getPlayers({name: playerName})[0];
  if (playerName !== undefined) send("inventory", JSON.stringify(player ? {gameMode: player.getGameMode(), items: inventory(player)} : null));
  send("done", ticks - remaining, Number(tickTag), world.getAbsoluteTime());
  if (interval !== undefined) system.clearRun(interval);
  if (player && clicks > 0) clickInteractions(player).catch((error: unknown) => send("click_error", String(error).replace(/\s+/g, "_"))).finally(() => send("click_done"));
  if (playerName !== undefined && actions.length) runActions(player).catch((error: unknown) => send("action_error", String(error).replace(/\s+/g, "_"))).finally(() => { send("action_done"); if (measuresPlay) sendProfile(); });
  if (!measuresPlay) sendProfile();
}

function sendProfile(): void {
  played = true;
  // In pieces, so that no console line gets too long, and without spaces, which a line can lose at its ends.
  profiler?.finish().then(result => { for (const piece of JSON.stringify(result).replaceAll(" ", "\\u0020").match(/.{1,4000}/gs) ?? []) send("profile", piece); },
    (error: unknown) => send("profile_error", String(error).replace(/\s+/g, "_"))).finally(() => send("profile_done"));
}

const bare = (dimension: string) => dimension.replace(/^minecraft:/, "");
const changed = (before: Set<string>) => [...completedAdvancements()].filter(key => !before.has(key));

/**
 * The GameTest click comes first; when it changes no advancement, the click is injected into the event's handler, as
 * the server tests do (#409/#732).
 */
async function rightClick(player: Player, target: Entity): Promise<{via: SmokeClick["via"]; injected: boolean; fresh: string[]}> {
  const before = completedAdvancements();
  player.dimension.runCommand(`scriptevent je2be:smoke_sim ${JSON.stringify({name: playerName, id: target.id})}`);
  await system.waitTicks(3);
  let fresh = changed(before);
  if (fresh.length) return {via: "gametest", injected: false, fresh};
  if (!session || !target.isValid) return {via: null, injected: false, fresh};
  // As the event's handler does: a reward over a budget stops the runtime.
  try { dispatchEntityInteraction(session, player, target); } catch (error) { session.halt(); throw error; }
  await system.waitTicks(2);
  fresh = changed(before);
  return {via: fresh.length ? "injected" : null, injected: true, fresh};
}

type Position = readonly [number, number, number];
const vector = ([x, y, z]: Position) => ({x, y, z});
const hundredths = (value: number) => Math.round(value * 100) / 100;
const rounded = ({x, y, z}: Vector3): [x: number, y: number, z: number] => [hundredths(x), hundredths(y), hundredths(z)];
const halted = () => stopped || session?.isConsistent === false;

/** The block, or undefined while its chunk is not loaded. */
function blockAt(player: Player, at: Position) {
  try { return player.dimension.getBlock(vector(at)); } catch { return undefined; }
}

/** Ask the simulated player's pack for an input. */
async function simulate(request: object, ticks = 20): Promise<void> { await ask(request, ticks); }
/** The same, for what the pack answers. */
async function ask(request: object, ticks = 20): Promise<ActionInput> {
  let answer: {ok: boolean; error?: string} & ActionInput | undefined;
  const handler = system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
    if (id === "je2be:smoke_sim_done") answer = JSON.parse(message) as typeof answer;
  });
  try {
    system.sendScriptEvent("je2be:smoke_sim", JSON.stringify(request));
    for (let wait = 0; wait < ticks && !answer; wait++) await system.waitTicks(1);
  } finally { system.afterEvents.scriptEventReceive.unsubscribe(handler); }
  if (!answer?.ok) throw Error(answer ? answer.error ?? "the game refused the input" : "the simulated player did not answer");
  return answer;
}

/** A real player cannot reach farther, and GameTest does not check it. */
const reach = 7;
function checkReach(player: Player, at: Position): void {
  const distance = headDistance(player, vector(at));
  if (distance > reach) throw Error(`too far: ${distance.toFixed(1)} blocks`);
}

const center = ([x, y, z]: Position): Position => [x + 0.5, y + 0.5, z + 0.5];
const headDistance = (player: Player, {x, y, z}: {x: number; y: number; z: number}): number => {
  const head = player.getHeadLocation();
  return Math.hypot(x - head.x, y - head.y, z - head.z);
};

/** Entities that the ray query finds and a click passes through (#1837). */
const unclickable = ["minecraft:arrow"];
/**
 * What the line of sight to `aim` meets before `target`: the type of the entity or block, or undefined. The queries found
 * what `SimulatedPlayer.interact` hits, except for a boat (docs/findings/04-Script-API/1837-line-of-sight.md).
 */
function inTheWay(player: Player, aim: Vector3, target: Block | Entity): string | undefined {
  // What is only told must not fail the operation, such as at the edge of the loaded chunks.
  try { return firstOnSight(player, aim, target); } catch { return undefined; }
}
/** For the operations that no ray does: what is in the way, and whether the target is farther than a ray goes (#1866). */
function sight(player: Player, aim: Vector3, target: Block | Entity): ActionInput {
  let blocked: string | undefined;
  try { blocked = firstOnSight(player, aim, target); } catch { blocked = "unknown"; }
  return {...(blocked !== undefined && {blocked}), ...(headDistance(player, aim) > rayReach && {far: true})};
}
/** `SimulatedPlayer.interact` goes no farther. */
const rayReach = 6;
function firstOnSight(player: Player, aim: Vector3, target: Block | Entity): string | undefined {
  const from = player.getHeadLocation(), to = {x: aim.x - from.x, y: aim.y - from.y, z: aim.z - from.z}, length = Math.hypot(to.x, to.y, to.z);
  if (!length) return undefined;
  const maxDistance = length + 1, {dimension} = player;
  const entities = dimension.getEntitiesFromRay(from, to, {maxDistance, ignoreBlockCollision: true, excludeTypes: unclickable})
    .filter(({entity}) => entity.id !== player.id).sort((a, b) => a.distance - b.distance);
  const hit = dimension.getBlockFromRay(from, to, {maxDistance, includePassableBlocks: true, includeLiquidBlocks: false});
  const block = hit && {type: hit.block.typeId, distance: headDistance(player, {x: hit.block.x + hit.faceLocation.x, y: hit.block.y + hit.faceLocation.y, z: hit.block.z + hit.faceLocation.z})};
  const other = entities.find(({entity}) => !("nameTag" in target) || entity.id !== target.id);
  const first = other && !(block && block.distance <= other.distance) ? {type: other.entity.typeId, distance: other.distance} : block;
  if (!("nameTag" in target)) {
    const isTarget = hit && first === block && hit.block.x === target.x && hit.block.y === target.y && hit.block.z === target.z;
    return isTarget ? undefined : first?.type;
  }
  const {center: middle, extent} = entityBox(target);
  if ((["x", "y", "z"] as const).every(axis => Math.abs(from[axis] - middle[axis]) <= extent[axis])) return undefined;
  // A menu's text and wall are flush with the front of its interactions (#1864).
  const reached = (entities.find(({entity}) => entity.id === target.id)?.distance ?? length) - 0.01;
  return first && first.distance < reached ? first.type : undefined;
}

/** From the middle of its block to the side that a button or a lever is on. */
const sides: Record<string, Position> = {
  0: [0, 1, 0], 1: [0, -1, 0], 2: [0, 0, 1], 3: [0, 0, -1], 4: [1, 0, 0], 5: [-1, 0, 0],
  down: [0, 1, 0], up: [0, -1, 0], north: [0, 0, 1], south: [0, 0, -1], west: [1, 0, 0], east: [-1, 0, 0],
};
/**
 * Look at the button or lever and press it by the line of sight, as a client does. When that does not press it, GameTest's
 * own input does, which nothing stops. With something in the way the ray is not tried: it would click that instead.
 */
async function press(player: Player, block: Block): Promise<ActionInput> {
  const states = block.permutation.getAllStates(), at: Position = [block.x, block.y, block.z];
  // Such as "south" and "up_north_south"
  const side = sides[String(states.facing_direction ?? states.lever_direction).split("_")[0]!] ?? [0, 0, 0], middle = center(at);
  const aim = {x: middle[0] + side[0] * 0.4, y: middle[1] + side[1] * 0.4, z: middle[2] + side[2] * 0.4};
  // The tick that the answer takes also turns the head, which a steep view needs.
  await simulate({op: "look", to: aim});
  const blocked = inTheWay(player, aim, block);
  if (!blocked && (await ask({op: "press_ray", block: vector(at)})).ray) return {ray: true};
  await simulate({op: "press", block: vector(at)});
  return {ray: false, ...(blocked && {blocked})};
}

/** The nearest block of the type between two corners. A button that is still pressed is passed over: nobody can press it. */
function findBlock(player: Player, {block, from, to}: Extract<BlockSpot, {block: string}>): Position {
  const found = [...player.dimension.getBlocks(new BlockVolume(vector(from), vector(to)), {includeTypes: [block]}).getBlockLocationIterator()]
    .map(({x, y, z}): Position => [x, y, z]);
  const free = found.filter(at => blockAt(player, at)?.permutation.getAllStates().button_pressed_bit !== true);
  if (!free.length) throw Error(found.length ? `every ${block} in the range is still pressed` : `no ${block} in the range`);
  const away = (at: Position) => headDistance(player, vector(center(at)));
  return free.reduce((best, at) => away(at) < away(best) ? at : best);
}

/** The nearest entity that a Bedrock selector finds from the player. */
async function findEntity(player: Player, selector: string): Promise<Entity> {
  const id = "je2be:smoke_selected", found: Entity[] = [];
  const handler = system.afterEvents.scriptEventReceive.subscribe(event => { if (event.id === id && event.sourceEntity) found.push(event.sourceEntity); });
  try {
    player.runCommand(`execute as ${selector} run scriptevent ${id}`);
    await system.waitTicks(1);
  } finally { system.afterEvents.scriptEventReceive.unsubscribe(handler); }
  const away = (entity: Entity) => headDistance(player, entityBox(entity).center);
  const nearest = found.filter(entity => entity.isValid && entity.id !== player.id && entity.dimension.id === player.dimension.id)
    .sort((a, b) => away(a) - away(b))[0];
  if (!nearest) throw Error("no entity matches the selector");
  return nearest;
}

async function look(player: Player, at: Position): Promise<void> {
  await simulate({op: "look", to: vector(at)});
  await system.waitTicks(2);
  const head = player.getHeadLocation(), view = player.getViewDirection(), distance = headDistance(player, vector(at));
  // Within 2.5 degrees; 0.4 were measured (#1745).
  if (!halted() && ((at[0] - head.x) * view.x + (at[1] - head.y) * view.y + (at[2] - head.z) * view.z) / distance < 0.999) throw Error("the player does not look there");
}

const inventoryOf = (player: Player) => player.getComponent("minecraft:inventory")!.container!;

/**
 * Walk in a straight line, and jump where a block stops the player, as a person does. Being moved elsewhere by the work
 * ends the walk, as it does for a pressure plate.
 */
async function walk(player: Player, to: Position): Promise<void> {
  const dimension = player.dimension.id, left = () => Math.hypot(player.location.x - to[0], player.location.z - to[2]);
  await simulate({op: "walk", to: vector(to)});
  try {
    let last = player.location, best = left(), stuck = 0;
    for (let tick = 0; tick < walkTicks && !halted(); tick++) {
      if (left() < 0.3) {
        // It may be in the air above a step or a hole.
        for (let wait = 0; wait < 20 && !player.isOnGround; wait++) await system.waitTicks(1);
        if (Math.abs(player.location.y - to[1]) > 1) throw Error("the player arrived at another height");
        return;
      }
      await system.waitTicks(1);
      const {x, y, z} = player.location, moved = Math.hypot(x - last.x, z - last.z);
      if (moved > 1.5 || player.dimension.id !== dimension) return;
      last = {x, y, z};
      if (left() < best - 0.02) { best = left(); stuck = 0; continue; }
      if (++stuck > 40) throw Error(`the way is blocked ${left().toFixed(1)} blocks before the end`);
      if (stuck % 10 === 3 && player.isOnGround) await simulate({op: "jump"}).catch(() => {});
    }
    if (!halted()) throw Error("the walk took too long");
  } finally { await simulate({op: "stop_walking"}); }
}
/** `tools/smoke-corpus.ts` waits as long. */
const walkTicks = 1200;

/** GameTest's Direction and the middle of the face. */
const faces: Record<BlockFace, [direction: string, spot: Position]> = {
  up: ["Up", [0.5, 1, 0.5]], down: ["Down", [0.5, 0, 0.5]], north: ["North", [0.5, 0.5, 0]],
  south: ["South", [0.5, 0.5, 1]], west: ["West", [0, 0.5, 0.5]], east: ["East", [1, 0.5, 0.5]],
};
/** GameTest accepts a use that changes nothing, so the block's own event decides. */
async function useOnBlock(player: Player, at: Position, face: BlockFace): Promise<ActionInput> {
  const held = inventoryOf(player).getItem(player.selectedSlotIndex);
  // GameTest has no use of an empty hand on a block.
  if (!held) throw Error("the hand is empty");
  const clicked = blockAt(player, at);
  if (!clicked) throw Error("the block is not loaded");
  const [direction, spot] = faces[face];
  checkReach(player, [at[0] + spot[0], at[1] + spot[1], at[2] + spot[2]]);
  const input = faceSight(player, clicked, spot);
  const here = (event: {player: Player; block: {x: number; y: number; z: number}}) =>
    event.player.id === player.id && event.block.x === at[0] && event.block.y === at[1] && event.block.z === at[2];
  let acted = false, taken = false;
  const after = world.afterEvents.playerInteractWithBlock.subscribe(event => { acted ||= here(event); });
  // Subscribed after the runtime, which cancels the clicks that it answers itself, such as on a sign.
  const before = world.beforeEvents.playerInteractWithBlock.subscribe(event => { taken ||= event.cancel && here(event); });
  try {
    await simulate({op: "look", to: vector([at[0] + spot[0], at[1] + spot[1], at[2] + spot[2]])});
    // An earlier use refuses the next one for 10 ticks (#1287).
    for (let tick = 0; ; tick++) {
      try { await simulate({op: "use", block: vector(at), face: direction, at: vector(spot)}); break; }
      catch (error) { if (tick >= 15 || halted()) throw error; }
    }
    await system.waitTicks(2);
  } finally {
    world.afterEvents.playerInteractWithBlock.unsubscribe(after);
    world.beforeEvents.playerInteractWithBlock.unsubscribe(before);
  }
  const block = blockAt(player, at);
  if (taken && block && isLockedFor(block, held)) throw Error("the container is locked");
  if (!acted && !taken && !halted()) throw Error(`${held.typeId} does nothing there`);
  return input;
}
/** What is before the middle of the block's face. A face that is turned away has the block itself before it. */
function faceSight(player: Player, block: Block, spot: Position): ActionInput {
  const head = player.getHeadLocation(), middle = vector(center([block.x, block.y, block.z]));
  const aim = {x: block.x + spot[0], y: block.y + spot[1], z: block.z + spot[2]};
  const toFace = sight(player, aim, block);
  const outside = (["x", "y", "z"] as const).reduce((sum, axis) => sum + (head[axis] - aim[axis]) * (aim[axis] - middle[axis]), 0) > 0;
  if (!outside) return {...toFace, blocked: block.typeId};
  // The face of a block that is not full, such as a carpet, is not where the ray meets it.
  return toFace.blocked === undefined || sight(player, middle, block).blocked !== undefined ? toFace : {...(toFace.far && {far: true})};
}

/** Move `count` of one item type, all or nothing. `fromSlot` and `toSlot` narrow the slots. */
function transfer(from: Container, to: Container, item: string, count: number, fromSlot?: number, toSlot?: number): void {
  const sources = Array.from({length: from.size}, (_, slot) => slot)
    .filter(slot => (fromSlot === undefined || slot === fromSlot) && from.getItem(slot)?.typeId === item);
  const found = sources.reduce((sum, slot) => sum + from.getItem(slot)!.amount, 0);
  if (found < count) throw Error(`${found} of ${count} ${item} there`);
  // Plan on copies, so that a full container changes nothing.
  const planned = Array.from({length: to.size}, (_, slot) => to.getItem(slot)), changed = new Set<number>();
  const taken: [slot: number, rest: number][] = [];
  let left = count;
  for (const slot of sources) {
    if (!left) break;
    const stack = from.getItem(slot)!, moving = Math.min(left, stack.amount);
    let rest = moving;
    for (const fill of [true, false]) for (let target = 0; target < planned.length && rest; target++) {
      if (toSlot !== undefined && target !== toSlot) continue;
      const there = planned[target];
      if (fill ? !there?.isStackableWith(stack) : there) continue;
      const amount = Math.min(rest, stack.maxAmount - (there?.amount ?? 0));
      if (amount <= 0) continue;
      const next = stack.clone();
      next.amount = amount + (there?.amount ?? 0);
      planned[target] = next;
      changed.add(target);
      rest -= amount;
    }
    if (rest) throw Error(`no room for ${count} ${item}`);
    taken.push([slot, stack.amount - moving]);
    left -= moving;
  }
  for (const target of changed) to.setItem(target, planned[target]);
  for (const [slot, rest] of taken) {
    const stack = from.getItem(slot)!;
    if (rest) stack.amount = rest;
    from.setItem(slot, rest ? stack : undefined);
  }
}

const interactionAt = (player: Player, location: {x: number; y: number; z: number}): Entity | undefined =>
  player.dimension.getEntities({type: "je2be:interaction", location, maxDistance: 1, closest: 1})[0];

/** Exchange the slot of a container that refills itself: between `take` and `put`, the refill would come first. */
function swap(own: Container, container: Container, item: string, count: number, slot: number): void {
  const there = container.getItem(slot);
  if (there) container.setItem(slot, undefined);
  try { transfer(own, container, item, count, undefined, slot); } catch (error) { container.setItem(slot, there); throw error; }
  if (there && own.addItem(there)) throw Error(`no room for ${there.typeId} in the inventory`);
}

/** Put items into the first bundle of the inventory that takes them all. The game's own limits decide. */
function pack(own: Container, item: string, count: number): void {
  let refused = "no bundle in the inventory";
  for (let slot = 0; slot < own.size; slot++) {
    // A copy: the bundle in the inventory changes only when it is put back.
    const bundle = own.getItem(slot), inside = bundle?.getComponent("minecraft:inventory")?.container;
    if (!bundle || !inside) continue;
    try { transfer(own, inside, item, count); } catch (error) { refused = String(error).replace(/^Error: /, ""); continue; }
    own.setItem(slot, bundle);
    return;
  }
  throw Error(refused);
}

/** What the work's own state is now, to compare with an `expect` or a `when`. */
function observed(player: Player, state: WorkState): string | number {
  if ("block" in state) return blockAt(player, state.at)?.typeId ?? "unloaded";
  if ("score" in state) return session?.state.scores.get(state.score, state.objective) ?? "nothing";
  const entry = (from: unknown, key: string) => from instanceof Map ? (from as ReadonlyMap<string, {value: unknown}>).get(key)?.value
    : Array.isArray(from) && /^\d+$/.test(key) ? (from as {value: unknown}[])[Number(key)]?.value : undefined;
  const root = session?.state.storage.get(state.storage)?.value;
  const value = entry(root, state.key) ?? state.key.split(".").reduce(entry, root);
  return typeof value === "number" || typeof value === "string" ? value : value === undefined ? "nothing" : "not a number or a string";
}
const holds = (player: Player, state: WorkState) => observed(player, state) === ("block" in state ? state.block : state.value);

/** Where the player has a crafting table open. The simulated player cannot close it, and a click on an open one opens nothing. */
let openTable: string | undefined;
function watchTables(): void {
  world.afterEvents.blockContainerOpened.subscribe(({block, openSource}) => {
    if (block.typeId === "minecraft:crafting_table" && openSource.entity?.typeId === "minecraft:player") openTable = [block.x, block.y, block.z].join(" ");
  });
  world.afterEvents.blockContainerClosed.subscribe(({block}) => { if (block.typeId === "minecraft:crafting_table") openTable = undefined; });
}

/** The changes that a craft at a table was seen to make to the inventory (poc/recipe-crafted, #1633): the ingredients leave it, then the result comes. */
async function craft(player: Player, at: Position, {uses, item, count}: Extract<PlayerAction, {do: "craft"}>): Promise<void> {
  const type = blockAt(player, at)?.typeId;
  if (type !== "minecraft:crafting_table") throw Error(`not a crafting table: ${type ?? "unloaded"}`);
  checkReach(player, center(at));
  const own = inventoryOf(player), slots = Array.from({length: own.size}, (_, slot) => slot);
  // Everything that can refuse the craft comes before the first change.
  const made = new ItemStack(item, count);
  for (const [id, wanted] of Object.entries(uses)) {
    const found = slots.reduce((sum, slot) => { const stack = own.getItem(slot); return stack?.typeId === id ? sum + stack.amount : sum; }, 0);
    if (found < wanted) throw Error(`${found} of ${wanted} ${id} in the inventory`);
  }
  if (!own.emptySlotsCount) throw Error("no room for the result in the inventory");
  const here = at.join(" ");
  if (openTable !== here) {
    await simulate({op: "press", block: vector(at)});
    for (let tick = 0; tick < 5 && openTable !== here; tick++) await system.waitTicks(1);
    if (openTable !== here) throw Error("the crafting table did not open");
  }
  for (const [id, wanted] of Object.entries(uses)) {
    let left = wanted;
    for (const slot of slots) {
      const stack = own.getItem(slot);
      if (!left || stack?.typeId !== id) continue;
      const rest = Math.max(0, stack.amount - left);
      left -= stack.amount - rest;
      if (rest) stack.amount = rest;
      own.setItem(slot, rest ? stack : undefined);
    }
    await system.waitTicks(1);
  }
  own.addItem(made);
}

async function perform(player: Player, action: PlayerAction): Promise<ActionInput | void> {
  if (action.do === "wait") return;
  if (action.do === "jump") return simulate({op: "jump"});
  if (action.do === "sneak") {
    player.isSneaking = true;
    try { for (let tick = 0; tick < action.hold && !halted(); tick++) await system.waitTicks(1); }
    finally { if (player.isValid) player.isSneaking = false; }
    return;
  }
  if (action.do === "crawl") {
    await simulate({op: "crawl", on: action.on});
    for (let tick = 0; tick < 20 && !halted(); tick++) {
      if (player.isSwimming === action.on) return;
      await system.waitTicks(1);
    }
    if (!halted()) throw Error(action.on ? "the player did not lie down" : "the player did not stand up");
    return;
  }
  if (action.do === "expect") {
    for (let tick = 0; tick < action.ticks && !halted(); tick++) {
      if (holds(player, action)) return;
      await system.waitTicks(1);
    }
    if (!holds(player, action)) throw Error(`expected ${"block" in action ? action.block : action.value}, found ${observed(player, action)}`);
    return;
  }
  if (action.do === "hold") {
    const container = player.getComponent("minecraft:inventory")?.container;
    for (let slot = 0; slot < 9; slot++) if (container?.getItem(slot)?.typeId === action.item) { player.selectedSlotIndex = slot; return; }
    throw Error(`not in the hotbar: ${action.item}`);
  }
  if (action.do === "move") {
    player.teleport(vector(action.to), action.dimension && {dimension: world.getDimension(action.dimension)});
    for (let wait = 0; wait < 200; wait++) {
      await system.waitTicks(1);
      if (!blockAt(player, action.to)) continue;
      if (!action.land) return;
      // Long enough to fall more than a step when nothing is there.
      await system.waitTicks(10);
      const {x, y, z} = player.location;
      if (!player.isOnGround || Math.hypot(x - action.to[0], z - action.to[2]) > 0.5 || Math.abs(y - action.to[1]) > 0.6) throw Error("the player does not stand there");
      return;
    }
    throw Error("the destination did not load");
  }
  if (action.do === "walk") return walk(player, action.to);
  if (action.do === "pack") return pack(inventoryOf(player), action.item, action.count);
  if (action.do === "throw" || action.do === "use_item") {
    if (action.do === "use_item" && !inventoryOf(player).getItem(player.selectedSlotIndex)) throw Error("the hand is empty");
    if (action.toward) {
      await simulate({op: "look", to: vector(action.toward)});
      await system.waitTicks(2);
    }
    return simulate(action.do === "throw" ? {op: "throw", count: action.count} : {op: "use_item"});
  }
  if (action.do === "look") {
    if (!("entity" in action)) return look(player, action.at);
    const target = await findEntity(player, action.entity), aim = entityBox(target).center;
    await look(player, [aim.x, aim.y, aim.z]);
    // Any distance is right for a look.
    const {blocked} = sight(player, aim, target);
    return blocked === undefined ? {} : {blocked};
  }
  if (action.do === "respawn") {
    for (let tick = 0; !isDead(player); tick++) {
      if (tick >= action.ticks) throw Error("the player did not die");
      if (halted()) return;
      await system.waitTicks(1);
    }
    // The world spawn's chunks may have to load.
    return simulate({op: "respawn"}, 200);
  }
  if (action.do === "hit") {
    const {blocked, far} = await ask({op: "hit", type: action.type, near: action.at && vector(action.at), toward: action.toward && vector(action.toward), reach, ticks: action.ticks}, action.ticks + 20);
    return {...(blocked !== undefined && {blocked}), ...(far && {far})};
  }
  if ("tag" in action) {
    const marked = player.dimension.getEntities({tags: [action.tag], location: player.location, closest: 100});
    if (!marked.length) throw Error("no entity has the tag");
    for (const {location} of marked) {
      const target = interactionAt(player, location);
      if (!target) continue;
      checkReach(player, [location.x, location.y, location.z]);
      return click(player, target);
    }
    throw Error("no interaction entity within 1 block of an entity with the tag");
  }
  const at = "from" in action ? findBlock(player, action) : action.at;
  if (action.do === "use") return useOnBlock(player, at, action.face);
  // An operation can change what is before it, so this comes first.
  const seen = () => { const block = blockAt(player, at); return block ? sight(player, vector(center(at)), block) : {}; };
  if (action.do === "craft") {
    const input = seen();
    await craft(player, at, action);
    return input;
  }
  if (action.do === "put" || action.do === "take") {
    const block = blockAt(player, at), container = block?.getComponent("minecraft:inventory")?.container;
    if (!block || !container) throw Error(`not a container: ${block?.typeId ?? "unloaded"}`);
    checkReach(player, center(at));
    const own = inventoryOf(player);
    if (isLockedFor(block, own.getItem(player.selectedSlotIndex))) throw Error("the container is locked");
    if (action.slot !== undefined && action.slot >= container.size) throw Error(`the container has ${container.size} slots`);
    const input = seen();
    // The simulated player cannot close a container, so it is not opened.
    if (action.do === "put" && action.swap && action.slot !== undefined) swap(own, container, action.item, action.count, action.slot);
    else if (action.do === "put") transfer(own, container, action.item, action.count, undefined, action.slot);
    else transfer(container, own, action.item, action.count, action.slot);
    return input;
  }
  if (action.do === "press") {
    const block = blockAt(player, at);
    if (!block || !/_button$|:lever$/.test(block.typeId)) throw Error(`not a button or a lever: ${block?.typeId ?? "unloaded"}`);
    checkReach(player, center(at));
    return press(player, block);
  }
  if (action.do === "break") {
    const type = blockAt(player, at)?.typeId;
    if (!type || type === "minecraft:air") throw Error(`nothing to break: ${type ?? "unloaded"}`);
    checkReach(player, center(at));
    const held = player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex);
    if (player.getGameMode() === GameMode.Adventure && !held?.getCanDestroy().some(id => bare(id) === bare(type))) {
      throw Error(`${held?.typeId ?? "an empty hand"} cannot break ${type} in Adventure`);
    }
    const input = seen();
    await simulate({op: "break", block: vector(at)});
    for (let tick = 0; tick < 100 && !halted(); tick++) {
      if (blockAt(player, at)?.typeId !== type) return input;
      await system.waitTicks(1);
    }
    if (halted()) return input;
    await simulate({op: "stop_breaking"});
    throw Error(`the block did not break: ${type}`);
  }
  if (action.do === "stand") {
    const type = blockAt(player, at)?.typeId, from = player.location;
    if (!type?.endsWith("_pressure_plate")) throw Error(`not a pressure plate: ${type ?? "unloaded"}`);
    player.teleport({x: at[0] + 0.5, y: at[1], z: at[2] + 0.5});
    let pressed = false;
    for (let tick = 0; tick < action.hold && !halted(); tick++) {
      await system.waitTicks(1);
      const block = blockAt(player, at);
      // A function that the plate runs can replace it.
      pressed ||= !!block && (block.typeId !== type || Number(block.permutation.getAllStates().redstone_signal ?? 0) > 0);
    }
    // The plate may have moved the player away.
    const {x, y, z} = player.location;
    if (Math.abs(x - at[0] - 0.5) < 1 && Math.abs(y - at[1]) < 1.5 && Math.abs(z - at[2] - 0.5) < 1) player.teleport(from);
    if (!pressed && !halted()) throw Error("the pressure plate was not pressed");
    return;
  }
  const target = interactionAt(player, vector(at));
  if (!target) throw Error("no interaction entity within 1 block");
  checkReach(player, at);
  return click(player, target, action.do === "left_click");
}

/**
 * GameTest right-clicks an entity through anything, so what is in the way is only told. A left click goes by the line of
 * sight when nothing is in the way, as a client's does, and otherwise through anything too (#1866).
 */
async function click(player: Player, target: Entity, left = false): Promise<ActionInput> {
  const aim = entityBox(target).center;
  if (!left) return {...sight(player, aim, target), injected: (await rightClick(player, target)).injected};
  // The tick that the answer takes also turns the head.
  await simulate({op: "look", to: aim});
  const input = sight(player, aim, target);
  if (input.blocked === undefined && (await ask({op: "attack_ray", id: target.id})).ray) return {ray: true, ...input};
  await simulate({op: "attack", id: target.id});
  return {ray: false, ...input};
}

const isDead = (player: Player) => player.getComponent("minecraft:health")?.currentValue === 0;

/**
 * A simulated player neither loads nor runs the chunks around it, as a real one does: circuits stand still there (#1717).
 * A ticking area of the smallest simulation distance, 4 chunks, goes with the player instead. Returns what ends it.
 */
function runChunksAround(player: Player): () => void {
  const names = ["je2be_smoke_a", "je2be_smoke_b"] as const;
  let at: {dimension: string; x: number; z: number; name: string} | undefined;
  const remove = ({dimension, name}: NonNullable<typeof at>) => { world.getDimension(dimension).runCommand(`tickingarea remove ${name}`); };
  const follow = () => {
    if (!player.isValid) return;
    const {x, y, z} = player.location, dimension = player.dimension.id;
    if (at && at.dimension === dimension && Math.max(Math.abs(x - at.x), Math.abs(z - at.z)) < 16) return;
    const last = at, name = last?.name === names[0] ? names[1] : names[0];
    player.dimension.runCommand(`tickingarea add circle ${Math.floor(x)} ${Math.floor(y)} ${Math.floor(z)} 4 ${name}`);
    at = {dimension, x, z, name};
    // The new one is there first, so that the chunks of both stay loaded.
    if (last) remove(last);
  };
  follow();
  const run = system.runInterval(follow, 1);
  return () => { system.clearRun(run); if (at) remove(at); };
}

/** Whether the player could have walked to the destinations of the moves (#1787), by the number of the step. */
const routes = new Map<number, MoveRoute>();
/** The search goes no farther (poc/navigation-path). */
const routeReach = 16;
/** Where a step that teleports puts the player. */
const destination = (action: PlayerAction | undefined): Position | undefined => action?.do === "move" ? action.to
  : action?.do === "stand" ? [action.at[0] + 0.5, action.at[1], action.at[2] + 0.5] : undefined;
function watchRoutes(): void {
  system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
    if (id !== "je2be:smoke_route_done") return;
    for (const {index, from, ground, full, end} of JSON.parse(message) as {index: number; from: Vector3; ground: boolean; full?: boolean; end?: Vector3}[]) {
      const to = destination(actions[index]);
      if (!to) continue;
      const [x, y, z] = to;
      const way = !ground ? "air" : Math.hypot(x - from.x, y - from.y, z - from.z) > routeReach ? "far"
        // A destination in the air counts as the floor under it.
        : full && end && Math.abs(y - end.y) < 1 ? "found" : "none";
      routes.set(index, {from: rounded(from), way, ...(way === "none" && end && {end: rounded(end)})});
    }
  });
}
/**
 * Search the ways to the moves and pressure plates that can come next after step `index`: those up to the first step without a condition.
 * Asked before the last tick of the step, so that the answer costs the operations no tick: a work's timing can depend on it.
 */
function askRoutes(player: Player, index: number): void {
  const asked: {index: number; to: Vector3}[] = [];
  for (let next = index + 1; next < actions.length; next++) {
    const action = actions[next]!, to = destination(action);
    if (to && !(action.do === "move" && action.route === false)) {
      if (action.do === "move" && action.dimension && bare(action.dimension) !== bare(player.dimension.id)) routes.set(next, {from: rounded(player.location), way: "dimension"});
      else asked.push({index: next, to: vector(to)});
    }
    if (!action.when) break;
  }
  if (asked.length) system.sendScriptEvent("je2be:smoke_route", JSON.stringify(asked));
}
/** The same in the last tick before the operations, for the way from where the player came in. */
function askFirstRoutes(): void {
  watchRoutes();
  const player = world.getPlayers({name: playerName!})[0];
  if (player && !isDead(player)) askRoutes(player, -1);
}

/** Do the work's operations in order and report each one, until the runtime stops (#1520). */
async function runActions(player: Player | undefined): Promise<void> {
  watchTables();
  const end = player && runChunksAround(player);
  try { await runSteps(player); } finally { end?.(); }
}

async function runSteps(player: Player | undefined): Promise<void> {
  for (const [index, action] of actions.entries()) {
    if (halted()) return;
    playing.step = index;
    const watch = watching = {times: [] as number[], started: new Set<string>(), lines: new Map<string, Set<string>>()};
    let error: string | undefined, skipped = false, input: ActionInput | void = undefined;
    try {
      if (!player?.isValid) throw Error("the simulated player is not in the world");
      if (action.do !== "respawn" && isDead(player)) throw Error("the simulated player is dead");
      skipped = !!action.when && !action.when.every(state => holds(player, state));
      if (!skipped) input = await perform(player, action);
    } catch (e) { error = String(e); }
    for (let tick = 0; tick < action.ticks && !skipped && !halted(); tick++) {
      if (tick === action.ticks - 1 && player?.isValid && !isDead(player)) askRoutes(player, index);
      await system.waitTicks(1);
    }
    // A launch outside a tick only halts the session; the next tick reports the stop.
    if (halted()) await system.waitTicks(2);
    const times = tickTimes(watch.times), at = player?.isValid ? player.location : undefined;
    const result: ActionResult = {index, done: error === undefined, ...(error !== undefined && {error}), ...(skipped && {skipped}), stopped: halted(),
      runTick: {ticks: times.ticks, max: times.max, over50: times.over50}, started: watch.started.size,
      failedLines: Object.fromEntries([...watch.lines].map(([code, lines]) => [code, lines.size])),
      ...(at && {position: rounded(at)}), ...(!skipped && routes.has(index) && {route: routes.get(index)!}), ...(input && {input})};
    send("action", JSON.stringify(result));
  }
}

/**
 * Move the player onto each converted interaction and right-click it once until a reward function starts. Interactions
 * with a tag that a right-click advancement names go first, then the nearest.
 */
async function clickInteractions(player: Player): Promise<void> {
  const origin = player.location, dimension = player.dimension;
  // Conditions of right-click advancements. An interaction whose tag they name comes first.
  const conditions = [...session?.state.advancements.definitions.values() ?? []].flatMap(definition => Object.values(definition.triggers ?? {}))
    .filter(p => "trigger" in p && p.trigger === "player_interacted_with_entity").map(p => JSON.stringify(p));
  const candidates = entities.filter(entry => entry.type === "je2be:interaction" && bare(entry.dimension) === bare(dimension.id))
    .map(entry => ({entry, named: entry.tags.some(tag => conditions.some(text => text.includes(tag))),
      distance: Math.hypot(entry.pos.x - origin.x, entry.pos.y - origin.y, entry.pos.z - origin.z)}))
    .sort((a, b) => Number(b.named) - Number(a.named) || a.distance - b.distance);
  send("click_candidates", candidates.length, candidates.filter(c => c.named).length);
  const clicked = clickStarted = new Set<string>();
  for (const [index, {entry, named, distance}] of candidates.slice(0, clicks).entries()) {
    const click: SmokeClick = {candidate: index, named, distance: Math.round(distance), found: false, via: null, completed: 0, rewards: [], rewardsStarted: [], started: 0};
    try {
      player.teleport(entry.pos, {dimension});
      let target: Entity | undefined;
      for (let wait = 0; wait < 100 && !target; wait++) {
        await system.waitTicks(1);
        target = dimension.getEntities({type: "je2be:interaction", location: entry.pos, maxDistance: 0.5, closest: 1})[0];
      }
      click.found = !!target;
      if (target && session) {
        // Pass the interaction's tick, so the player stands still.
        await system.waitTicks(2);
        clicked.clear();
        const {via, fresh} = await rightClick(player, target);
        click.via = via;
        const rewards = [...new Set(fresh.map(key => session!.state.advancements.definitions.get(key.split("\n")[1]!)?.reward).filter(id => id !== undefined))];
        click.completed = fresh.length;
        click.rewards = rewards.map(fn);
        click.rewardsStarted = rewards.filter(id => clicked.has(id)).map(fn);
        click.started = [...clicked].filter(id => !started.has(id)).length;
        click.inventory = inventory(player);
      }
    } catch (error) { click.error = String(error); }
    send("click", JSON.stringify(click));
    if (click.rewardsStarted.length) break;
  }
}

probeHooks.smoke = {
  functions(names) { ids = new Map([...names].sort().map((name, i) => [name, i + 1])); },
  phase(next) {
    if (next === "tick_stopped") stopped = true;
    if (ended) return;
    if (next === "init_failed" || next === "tick_stopped") {
      send(next, phase);
      if (next === "init_failed") close();
      return;
    }
    startedBy[phase as keyof typeof startedBy] = started.size;
    phase = next;
    send(next);
    if (next === "tick") {
      windowStart = {ms: Date.now(), tick: system.currentTick};
      // The runtime starts its interval first.
      interval = system.runInterval(() => {
        if (--remaining === 0) close();
        else if (remaining === 1 && actions.length) askFirstRoutes();
        else if (remaining % 20 === 0) flush();
      }, 1);
    }
  },
  tickTag() { if (!ended) tickTag = true; },
  repeat() { if (!ended && !repeated) { send("repeat"); repeated = true; } },
  // The runtime classifies the failure (packages/runtime-host/src/diagnostics.ts).
  functionFailure(id, line, code, error) {
    const number = ids.get(id) ?? 0;
    if (ended) {
      const key = `tick ${number} ${code} ${number} ${line}`;
      if (!watching || line <= 0 || seen.has(key)) return;
      seen.add(key);
      const kind = `${code} ${failureReason(code, error)}`;
      watching.lines.set(kind, (watching.lines.get(kind) ?? new Set<string>()).add(key));
      return;
    }
    count(failures, `${phase} ${number} ${code}`, number, line);
    count(reasons, `${phase} ${code} ${failureReason(code, error)}`, number, line);
  },
  functionStarted(id) {
    if (!ended) started.add(id);
    else {
      clickStarted?.add(id);
      if (watching && !started.has(id)) { started.add(id); watching.started.add(id); }
    }
  },
  charged(branches) { if (!ended && phase === "tick") maxBranches = Math.max(maxBranches, branches); },
};

// Stage timing of runTick in the window (#1313), as runtime-probe (#770): inclusive Date.now() time and calls, summed over
// the window and keyed by the call path. Host operations through state.host are timed too, as "host:<operation>", and a
// native delegate as "host:runNative:<command>". Only calls inside runTick count.
const stages: TickStages = {};
const path: string[] = [];
let inTick = false;
function timed<A extends unknown[], R>(name: string | ((...args: A) => string), original: (...args: A) => R) {
  return function (this: unknown, ...args: A): R {
    if (!inTick) return original.apply(this, args);
    path.push(typeof name === "string" ? name : name(...args));
    const key = path.join(">");
    const start = Date.now();
    try { return original.apply(this, args); }
    finally {
      const entry = stages[key] ??= [0, 0];
      entry[0] += Date.now() - start; entry[1]++;
      path.pop();
    }
  };
}
const methods = RuntimeSession.prototype;
if (!profiler) {
  methods.recordScoreTick = timed("recordScoreTick", methods.recordScoreTick);
  methods.syncScores = timed("syncScores", methods.syncScores);
  methods.runQueuedChains = timed("runQueuedChains", methods.runQueuedChains);
  methods.execute = timed("execute", methods.execute);
  methods.executeNativeNow = timed("executeNativeNow", methods.executeNativeNow);
  methods["executeWritable"] = timed("executeWritable", methods["executeWritable"]);
}

// The same host operations by the function line that called them ("fn-<n> <operation>"), so a cost can be traced to a
// function by its probe number. The entity hint is reduced to its shape: "entities[players]", "entities[tags]" or "entities".
// The function is state.executing at the call, so a callback reported after the line (functionFailure) may name another.
const hostByFunction: TickStages = {};
// Distinct blocks readBlockNbt read in one tick, to tell repeated reads of the same container from reads of many (#1313).
const nbtBlocks = new Set<string>();
let nbtBlocksSum = 0, nbtBlocksMax = 0;
function hostKey(name: string, args: unknown[]): string {
  if (name === "readBlockNbt") nbtBlocks.add(`${String(args[0])} ${(args[1] as number[]).join(" ")}`);
  const origin = session?.state.executing, at = origin ? fn(origin.function) : "-";
  if (name !== "entities") return `${at} ${name}`;
  return `${at} ${entitiesShape(args[0] as Parameters<typeof entitiesShape>[0])}`;
}

let hostTimed = false, hostDepth = 0;
function timeHost(): void {
  const host = session?.state.host as unknown as Record<string, unknown> | undefined;
  if (hostTimed || !host) return;
  hostTimed = true;
  for (const [name, operation] of Object.entries(host)) {
    if (typeof operation !== "function") continue;
    const run = (...args: unknown[]) => {
      // Only the outermost host operation, so a nested one is not counted twice.
      if (!inTick || hostDepth) return (operation as (...args: unknown[]) => unknown).apply(host, args);
      const key = hostKey(name, args), start = Date.now();
      hostDepth++;
      try { return (operation as (...args: unknown[]) => unknown).apply(host, args); }
      finally {
        hostDepth--;
        const entry = hostByFunction[key] ??= [0, 0];
        entry[0] += Date.now() - start; entry[1]++;
      }
    };
    host[name] = name === "runNative"
      ? timed((command: unknown) => `host:runNative:${(command as {name?: string} | undefined)?.name ?? "?"}`, run)
      : timed(`host:${name}`, run);
  }
}

probeHooks.tick = {
  runStart() {
    if (!profiler) timeHost();
    runStart = Date.now();
    inTick = measuresPlay ? ended && !played : !ended;
    if (inTick) profiler?.start(runStart);
  },
  runEnd() {
    if (inTick) profiler?.end();
    inTick = false;
    if (!ended) runTicks.push(Date.now() - runStart);
    else watching?.times.push(Date.now() - runStart);
    if (!ended) { nbtBlocksSum += nbtBlocks.size; nbtBlocksMax = Math.max(nbtBlocksMax, nbtBlocks.size); }
    nbtBlocks.clear();
  },
  committed() { if (!ended) committedTicks.push(Date.now() - runStart); },
};
