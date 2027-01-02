import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildMcstructure } from "@je2be/core";
import { BedrockServer } from "./bedrock.ts";
import { paths } from "./paths.ts";
import { createDataPack } from "./poc-kit.ts";

/**
 * GameTest の試験用プレイヤー（名前 `name`）を 8.5 -59 8.5 に置いた BDS で run を実行する。
 * プレイヤーを対象にするコマンド（playsound・tellraw・titleraw）の成功件数を観測するため（#90・#347）。
 */
export async function withSimulatedPlayer(
  name: string,
  run: (bds: BedrockServer) => Promise<void>,
  world?: string,
): Promise<void> {
  const pack = createSimulatedPlayerPack([name]);
  let bds: BedrockServer | undefined;
  try {
    bds = await BedrockServer.start({ behaviorPacks: [pack], betaApis: true, ...(world ? { world, worldSettings: "preserve" } : {}) });
    await spawnSimulatedPlayers(bds, [name]);
    await run(bds);
  } finally {
    try {
      await bds?.stop();
    } finally {
      rmSync(pack, { recursive: true, force: true });
    }
  }
}

function simulatedPlayerManifest(pack: string): { header: { uuid: string; version: number[] }; modules: { entry: string }[] } {
  const manifest = JSON.parse(readFileSync(join(paths.bridgePack, "manifest.json"), "utf8"));
  manifest.header.name = "je2be simulated player";
  manifest.header.uuid = randomUUID();
  manifest.modules[0].uuid = randomUUID();
  manifest.dependencies.push({ module_name: "@minecraft/server-gametest", version: "1.0.0-beta" });
  writeFileSync(join(pack, "manifest.json"), JSON.stringify(manifest));
  mkdirSync(join(pack, "scripts"));
  return manifest;
}

/**
 * A pack that puts one simulated player at `spawn` in `gameMode` when a converted world loads (#1300), like a player
 * who joins at the world spawn. If a solid block is there, the player stands on top of it. `scriptevent je2be:smoke_sim {"name","id"}` makes it right-click the entity `id`. With
 * `op` "press", "press_ray" (by the line of sight, answers with "ray"), "break" (`block`), "attack" (`id`), "attack_ray" (the same by the line of sight, answers with "ray"), "jump" or "stop_breaking", it answers with `je2be:smoke_sim_done {"ok","error"}` (#1520).
 * So do "look" (`to`), "walk" (`to`), "stop_walking", "crawl" (`on`), "throw" (`count`), "use_item", "use" (`block`, `face`, `at` on the block) and "hit"
 * (`type`, `near`, `reach`, `ticks`), which answers when it has hit or the ticks are over (#1732). With `toward`, it looks
 * there and waits until the target crosses the line of sight (#1607). Its answer tells what was in the way ("blocked") and whether the target was "far" (#1866). "respawn" puts a dead player where a real one would return (#1745).
 * `scriptevent je2be:smoke_route [{"index","to"}]` searches the ways to `to` without a step, and answers with
 * `je2be:smoke_route_done [{"index","from","ground","full","end"}]` (#1787).
 * The world needs the Beta APIs experiment.
 */
export function createSpawnedPlayerPack(dir: string, name: string, spawn: { x: number; y: number; z: number }, gameMode: "Survival" | "Creative" | "Adventure" | "Spectator"): { pack_id: string; version: number[] } {
  mkdirSync(dir);
  const manifest = simulatedPlayerManifest(dir);
  writeFileSync(join(dir, manifest.modules[0]!.entry), `
import { system, world, GameMode } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
let player;
// A world spawn can be inside the floor. A player put there falls through it, so stand on top instead (#1716).
async function leaveFloor({x, y, z}) {
  const dimension = player.dimension;
  // The API has no test for collision. A player lifted out of grass falls back into it.
  const filled = (up) => { const block = dimension.getBlock({x, y: y + up, z}); return block && !block.isAir && !block.isLiquid; };
  for (let tick = 0; tick < 100 && !dimension.getBlock({x, y, z}); tick++) await system.waitTicks(1);
  let up = 0;
  while (filled(up) || filled(up + 1)) up++;
  if (up) player.teleport({x, y: Math.floor(y) + up, z});
}
world.afterEvents.worldLoad.subscribe(async () => {
  const spawn = ${JSON.stringify(spawn)};
  try {
    player = spawnSimulatedPlayer({...spawn, dimension: world.getDimension("overworld")}, ${JSON.stringify(name)}, GameMode.${gameMode});
    // GameTest gives the player a spawn point here. A real one has none, and follows the world spawn (#1745).
    player.setSpawnPoint();
    await leaveFloor(spawn);
    console.log("JE2BE_SIMULATED_PLAYER_READY");
  } catch (error) { console.log("JE2BE_SIMULATED_PLAYER_FAILED " + String(error).replace(/\s+/g, " ")); }
});
// GameTest respawns a player without a spawn point on the spot, and never changes the dimension (#1745).
async function respawn() {
  if (!player.respawn()) return false;
  const own = player.getSpawnPoint(), {x, y, z} = own ?? world.getDefaultSpawnLocation();
  const to = {x: Math.floor(x) + 0.5, y, z: Math.floor(z) + 0.5};
  player.teleport(to, {dimension: own?.dimension ?? world.getDimension("overworld")});
  await leaveFloor(to);
  return true;
}
// interact() also returns true for an entity that it clicks instead. A button that is still pressed keeps its state.
function pressByRay(at) {
  const states = () => player.dimension.getBlock(at)?.permutation.getAllStates(), before = states();
  return player.interact() && (before?.button_pressed_bit === true || JSON.stringify(states()) !== JSON.stringify(before));
}
// attack() goes about 3 blocks, and does not tell what it hit. The event comes later in the tick or in the next one.
async function attackByRay(id) {
  let reached = false;
  const handler = world.afterEvents.entityHitEntity.subscribe(({damagingEntity, hitEntity}) => { reached ||= damagingEntity.id === player.id && hitEntity.id === id; });
  try {
    if (player.attack()) for (let tick = 0; tick < 2 && !reached; tick++) await system.waitTicks(1);
    // An attack that misses refuses the next one for 10 ticks.
    if (!reached) await system.waitTicks(10);
  } finally { world.afterEvents.entityHitEntity.unsubscribe(handler); }
  return reached;
}
// The whole selected stack leaves the hand, so the rest waits outside it.
function throwItems(count) {
  const container = player.getComponent("minecraft:inventory").container, slot = player.selectedSlotIndex, stack = container.getItem(slot);
  if (!stack || stack.amount < count) throw Error("the hand has " + (stack?.amount ?? 0) + " items");
  const rest = stack.amount - count;
  if (rest) { const thrown = stack.clone(); thrown.amount = count; container.setItem(slot, thrown); }
  const ok = player.dropSelectedItem();
  if (rest) { if (ok) stack.amount = rest; container.setItem(slot, stack); }
  return ok;
}
// How far the middle of a small projectile (0.3 blocks) is from the line of sight.
function offLine({x, y, z}, toward) {
  const head = player.getHeadLocation(), line = [toward.x - head.x, toward.y - head.y, toward.z - head.z], to = [x - head.x, y + 0.15 - head.y, z - head.z];
  const length = Math.hypot(...line), along = Math.max(0, line.reduce((sum, v, i) => sum + v * to[i], 0) / length);
  return Math.hypot(...to.map((v, i) => v - line[i] / length * along));
}
// What a hit goes through, as the probe tells for the other operations (#1866). An arrow lets a click through (#1837).
function hitSight(target) {
  const from = player.getHeadLocation(), low = target.location, high = target.getHeadLocation();
  const to = {x: low.x - from.x, y: (low.y + high.y) / 2 - from.y, z: low.z - from.z}, length = Math.hypot(to.x, to.y, to.z);
  let far = {};
  try {
    const entities = player.dimension.getEntitiesFromRay(from, to, {maxDistance: length + 1, ignoreBlockCollision: true, excludeTypes: ["minecraft:arrow"]})
      .filter(({entity}) => entity.id !== player.id).sort((a, b) => a.distance - b.distance);
    const reached = entities.find(({entity}) => entity.id === target.id)?.distance ?? length;
    // As far as attack() goes: 3.0 reached, 3.2 did not (#1866).
    if (reached > 3.1) far = {far: true};
    const hit = player.dimension.getBlockFromRay(from, to, {maxDistance: length, includePassableBlocks: true, includeLiquidBlocks: false});
    const before = entities.filter(({entity, distance}) => entity.id !== target.id && distance < reached).map(({entity, distance}) => ({type: entity.typeId, distance}));
    if (hit) {
      const {block, faceLocation: on} = hit, distance = Math.hypot(block.x + on.x - from.x, block.y + on.y - from.y, block.z + on.z - from.z);
      if (distance < reached) before.push({type: block.typeId, distance});
    }
    const first = before.sort((a, b) => a.distance - b.distance)[0];
    return {...(first && {blocked: first.type}), ...far};
  } catch { return {blocked: "unknown", ...far}; }
}
// Look at the target before the hit: a fireball flies back where the player looks.
async function hit({type, near, reach, ticks, toward}) {
  const away = ({x, y, z}) => { const head = player.getHeadLocation(); return Math.hypot(x - head.x, y - head.y, z - head.z); };
  let aimed, last = "no " + type;
  for (let tick = 0; tick <= ticks; tick++) {
    if (tick) await system.waitTicks(1);
    const target = player.dimension.getEntities({type, ...(near ? {location: near, maxDistance: 1} : {location: player.location, maxDistance: 64})})
      .filter(entity => entity.id !== player.id).sort((a, b) => away(a.location) - away(b.location))[0];
    if (!target) { aimed = undefined; continue; }
    const distance = away(target.location);
    if (toward) {
      const missed = offLine(target.location, toward);
      if (aimed && distance <= reach && missed <= 0.3) {
        const seen = hitSight(target);
        if (player.attackEntity(target)) return seen;
        last = "the game refused the hit";
      } else last = distance > reach ? "too far: " + distance.toFixed(1) + " blocks" : "not in the line of sight: " + missed.toFixed(1) + " blocks";
      player.lookAtLocation(toward);
      aimed = target.id;
      continue;
    }
    if (aimed === target.id && distance <= reach) {
      const seen = hitSight(target);
      if (player.attackEntity(target)) return seen;
      last = "the game refused the hit";
    } else if (distance > reach) last = "too far: " + distance.toFixed(1) + " blocks";
    player.lookAtEntity(target);
    aimed = target.id;
  }
  throw Error(last);
}
// The search also starts the walk. Stopped in the same tick, it moves and turns nothing (poc/navigation-path).
function searchRoute({index, to}) {
  const from = player.location, ground = player.isOnGround;
  if (!ground) return {index, from, ground};
  // On some floors, such as one at y 1, the 32-bit height ends up just under the floor, and the search would start inside it.
  const sunk = Math.ceil(from.y) - from.y, lifted = sunk > 0 && sunk < 0.001;
  if (lifted) player.teleport({...from, y: Math.ceil(from.y) + 0.01});
  try {
    const found = player.navigateToLocation(to);
    return {index, from, ground, full: found.isFullPath, end: found.getPath().at(-1)};
  } finally {
    player.stopMoving();
    if (lifted) player.teleport(from);
  }
}
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "je2be:smoke_route" || !player?.isValid) return;
  const found = [];
  for (const one of JSON.parse(message)) try { found.push(searchRoute(one)); } catch (error) { console.warn("je2be:smoke_route " + error); }
  system.sendScriptEvent("je2be:smoke_route_done", JSON.stringify(found));
});
system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
  if (id !== "je2be:smoke_sim") return;
  const request = JSON.parse(message);
  if (!request.op) {
    const target = world.getEntity(request.id);
    if (player?.isValid && target) player.interactWithEntity(target);
    return;
  }
  let ok = false, error, ray, seen;
  try {
    if (request.op === "press_ray") { ok = true; ray = false; ray = pressByRay(request.block); }
    else if (request.op === "press") { player.lookAtBlock(request.block); ok = player.interactWithBlock(request.block); }
    else if (request.op === "attack_ray") { ok = true; ray = false; ray = await attackByRay(request.id); }
    else if (request.op === "attack") ok = player.attackEntity(world.getEntity(request.id));
    else if (request.op === "break") { player.lookAtBlock(request.block); ok = player.breakBlock(request.block); }
    else if (request.op === "stop_breaking") { player.stopBreakingBlock(); ok = true; }
    else if (request.op === "jump") ok = player.jump();
    else if (request.op === "look") { player.lookAtLocation(request.to); ok = true; }
    else if (request.op === "walk") { player.moveToLocation(request.to); ok = true; }
    else if (request.op === "crawl") { if (request.on) player.swim(); else player.stopSwimming(); ok = true; }
    else if (request.op === "stop_walking") { player.stopMoving(); ok = true; }
    else if (request.op === "throw") ok = throwItems(request.count);
    else if (request.op === "use_item") ok = player.useItemInSlot(player.selectedSlotIndex);
    else if (request.op === "use") ok = player.useItemInSlotOnBlock(player.selectedSlotIndex, request.block, request.face, request.at);
    else if (request.op === "hit") { seen = await hit(request); ok = true; }
    else if (request.op === "respawn") ok = await respawn();
    else error = "unknown op " + request.op;
  } catch (e) { error = String(e).replace(/^Error: /, ""); }
  system.sendScriptEvent("je2be:smoke_sim_done", JSON.stringify({ok, error, ray, ...seen}));
});
`);
  return { pack_id: manifest.header.uuid, version: manifest.header.version };
}

export function createSimulatedPlayerPack(names: string[], withoutStructure = false): string {
  const pack = createDataPack({ empty: buildMcstructure({ size: [1, 2, 1], blocks: [] }) });
  const manifest = simulatedPlayerManifest(pack);
  // GameTest の構造物を置くと、変換済みの近くの回路を消す場合がある。
  const script = withoutStructure ? `
import { system, world, GameMode, ItemStack } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
const players = new Map();
world.afterEvents.worldLoad.subscribe(() => {
  for (const name of ${JSON.stringify(names)}) players.set(name, spawnSimulatedPlayer({x: 8.5, y: -59, z: 8.5, dimension: world.getDimension("overworld")}, name, GameMode.Survival));
  console.log("JE2BE_SIMULATED_PLAYER_READY");
});
${inputHandler}
` : `
import { register } from "@minecraft/server-gametest";
register("je2be", "simulated_player", (test) => {
  for (const name of ${JSON.stringify(names)}) test.spawnSimulatedPlayer({ x: 0, y: 0, z: 0 }, name);
  console.log("JE2BE_SIMULATED_PLAYER_READY");
}).structureName("je2be:empty").maxTicks(5000);
`;
  writeFileSync(join(pack, manifest.modules[0]!.entry), script);
  return pack;
}

// Player input that the client sends; the converted runtime observes it via normal world events.
// Only the structure-free pack (representative map) accepts these requests.
const inputHandler = `
function around(player, tag) {
  const at = ({x, y, z}) => [x, y, z].map(n => Math.round(n * 100) / 100), all = player.dimension.getEntities({excludeTypes: ["minecraft:player"]});
  const inventory = player.getComponent("minecraft:inventory")?.container, held = {};
  for (let i = 0; i < (inventory?.size ?? 0); i++) { const stack = inventory.getItem(i); if (stack) held[i] = stack.typeId + " x" + stack.amount; }
  return {
    health: player.getComponent("minecraft:health")?.currentValue, at: at(player.location), inventory: held,
    // Bedrock has no component that reads what a mob holds (#1136), so an item that left the hand shows only among \`items\` or in the inventory.
    targets: all.filter(e => e.hasTag(tag)).map(e => ({type: e.typeId, at: at(e.location)})),
    items: all.filter(e => e.typeId === "minecraft:item").map(e => ({item: e.getComponent("minecraft:item")?.itemStack.typeId, at: at(e.location)})),
    near: player.dimension.getEntities({location: player.location, maxDistance: 8, excludeTypes: ["minecraft:player", "minecraft:item"]}).map(e => ({type: e.typeId, at: at(e.location)})),
  };
}
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "je2be:sim") return;
  let request;
  try {
    request = JSON.parse(message);
    const player = players.get(request.name);
    if (!player?.isValid) throw Error("unknown simulated player " + request.name);
    const target = () => {
      const found = player.dimension.getEntities({tags: [request.tag]});
      if (found.length !== 1) throw Error("expected one entity tagged " + request.tag + ", found " + found.length);
      return found[0];
    };
    let result;
    if (request.op === "use") result = player.useItemInSlot(player.selectedSlotIndex);
    else if (request.op === "stop") result = player.stopUsingItem()?.typeId ?? null;
    else if (request.op === "select") player.selectedSlotIndex = request.slot;
    else if (request.op === "interact") result = player.interactWithEntity(target());
    else if (request.op === "around") result = around(player, request.tag);
    else if (request.op === "attack") result = player.attackEntity(target());
    // GameTest's interactWithBlock does not raise playerInteractWithBlock for a sign; using an item does (#589).
    else if (request.op === "useOnBlock") result = player.useItemOnBlock(new ItemStack(request.item), request.block, request.face, request.faceLocation);
    else if (request.op === "useHeldOnBlock") result = player.useItemInSlotOnBlock(player.selectedSlotIndex, request.block, request.face, request.faceLocation);
    else if (request.op === "drop") result = player.dropSelectedItem();
    else if (request.op === "chat") result = player.chat(request.message) ?? null;
    else if (request.op === "command") result = player.runCommand(request.command).successCount;
    else if (request.op === "disconnect") player.disconnect();
    else if (request.op === "permission") result = (player.commandPermissionLevel = request.level);
    else throw Error("unknown op " + request.op);
    console.log("JE2BE_SIM_RES " + JSON.stringify({key: request.key, ok: true, result}));
  } catch (error) {
    console.log("JE2BE_SIM_RES " + JSON.stringify({key: request?.key, ok: false, error: String(error)}));
  }
});
`;

export type SimulatedInput =
  /** `drop` throws the held stack. `disconnect` leaves the game. */
  | { op: "use" | "stop" | "drop" | "disconnect"; name: string }
  | { op: "select"; name: string; slot: number }
  | { op: "interact" | "attack"; name: string; tag: string }
  /** Changes nothing: the player, the entities with the tag, all dropped items and the mobs near the player, to explain a click that failed (#2199). */
  | { op: "around"; name: string; tag: string }
  /**
   * Right-click a block with an item (`SimulatedPlayer.useItemOnBlock`). `faceLocation` is relative to the block's north-west bottom corner.
   */
  | { op: "useOnBlock"; name: string; item: string; block: { x: number; y: number; z: number }; face: "Down" | "Up" | "North" | "South" | "West" | "East"; faceLocation: { x: number; y: number; z: number } }
  /** The same with the held item, which leaves the hand when the block takes it (#1222). */
  | { op: "useHeldOnBlock"; name: string; block: { x: number; y: number; z: number }; face: "Down" | "Up" | "North" | "South" | "West" | "East"; faceLocation: { x: number; y: number; z: number } }
  /** Chat text the client sends, including a typed `/command` (#724). */
  | { op: "chat"; name: string; message: string }
  /** `Entity.runCommand` with the player as the source (compared with chat in #724). */
  | { op: "command"; name: string; command: string }
  /** CommandPermissionLevel (0 = Any, 1 = GameDirectors) of the player. */
  | { op: "permission"; name: string; level: number };

let inputKey = 0;
/** GameTest の SimulatedPlayer にクライアント入力をさせる（createSimulatedPlayerPack(names, true) のパックが必要）。結果の値を返す。 */
export async function simulatedInput(bds: BedrockServer, input: SimulatedInput): Promise<unknown> {
  const key = `${process.pid}-${++inputKey}`;
  bds.console(`scriptevent je2be:sim ${JSON.stringify({ ...input, key })}`);
  const line = await bds.waitForLog((l) => l.includes("JE2BE_SIM_RES") && l.includes(`"key":"${key}"`), 10_000, `simulated input ${input.op}`);
  const response = JSON.parse(line.slice(line.indexOf("JE2BE_SIM_RES ") + 14)) as { ok: boolean; result?: unknown; error?: string };
  if (!response.ok) throw new Error(`simulated input ${input.op}: ${response.error}`);
  return response.result;
}

export async function spawnSimulatedPlayers(bds: BedrockServer, names: string[], withoutStructure = false): Promise<void> {
  if (!withoutStructure) {
    const started = await bds.exec("gametest run je2be:simulated_player");
    if (!started.ok || started.result?.successCount !== 1) throw new Error(`gametest did not start: ${JSON.stringify(started)}`);
  }
  await bds.waitForLog((line) => line.includes("JE2BE_SIMULATED_PLAYER_READY"), 10_000, "simulated player");
  for (const name of names) {
    const moved = await bds.exec(`tp ${name} 8.5 -59 8.5`);
    if (!moved.ok || moved.result?.successCount !== 1) throw new Error(`simulated player did not move: ${JSON.stringify(moved)}`);
  }
}
