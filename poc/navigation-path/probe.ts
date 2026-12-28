// `scriptevent probe:paths` を受けて、navigateToLocation の isFullPath と、実際に歩いて着くかを通路ごとに調べる（#1787）。
import { GameMode, system, world, type Vector3 } from "@minecraft/server";
import { spawnSimulatedPlayer, type SimulatedPlayer } from "@minecraft/server-gametest";

const dim = () => world.getDimension("overworld");
/** Feet on the floor of a lane. Below it are ten blocks of stone, so a hole is deeper than a player can climb. */
const Y = -50;
const goalZ = 12;
interface Lane { name: string; build: string[]; goal: number }
const lanes: Lane[] = [];
/** `~` is the west column of the lane's three, `^` the east one. The way is along z from 1 to `goalZ`, `goal` blocks up. */
const lane = (name: string, build: string[] = [], goal = 0) => { lanes.push({name, build, goal}); };
const fill = (y0: number, z0: number, y1: number, z1: number, block: string) => `fill ~ ${Y + y0} ${z0} ^ ${Y + y1} ${z1} ${block}`;
/** A wall across the lane with one opening in the middle column. */
const wall = (...opening: string[]) => [fill(0, 6, 5, 6, "stone"), ...opening];
const mid = (y: number, z: number, block: string) => `setblock | ${Y + y} ${z} ${block}`;

lane("flat");
lane("wall", wall());
lane("step up 1", [fill(0, 6, 0, 14, "stone")], 1);
lane("step up 2", [fill(0, 6, 1, 14, "stone")], 2);
lane("step up 1 under a ceiling of 2", [fill(0, 6, 0, 14, "stone"), fill(2, 1, 5, 5, "stone"), fill(3, 6, 5, 14, "stone")], 1);
lane("slab, then block", [fill(0, 5, 0, 5, "smooth_stone_slab"), fill(0, 6, 0, 14, "stone")], 1);
lane("slab", [fill(0, 6, 0, 14, "smooth_stone_slab")], 0.5);
for (const width of [1, 2, 3, 4]) lane(`gap ${width}`, [fill(-10, 6, -1, 5 + width, "air")]);
lane("gap 1, up 1", [fill(-10, 6, -1, 6, "air"), fill(0, 7, 0, 14, "stone")], 1);
lane("hole 1 deep", [fill(-1, 6, -1, 7, "air")]);
lane("hole 2 deep", [fill(-2, 6, -1, 7, "air")]);
for (const depth of [1, 2, 3, 4, 6, 9]) lane(`down ${depth}`, [fill(-depth, 6, -1, 14, "air")], -depth);
lane("ladder up 4", [fill(0, 6, 3, 14, "stone"), mid(0, 5, 'ladder ["facing_direction"=2]'), mid(1, 5, 'ladder ["facing_direction"=2]'), mid(2, 5, 'ladder ["facing_direction"=2]'), mid(3, 5, 'ladder ["facing_direction"=2]')], 4);
lane("ladder down 9", [fill(-9, 6, -1, 14, "air"), ...Array.from({length: 9}, (_, i) => mid(-1 - i, 6, 'ladder ["facing_direction"=3]'))], -9);
lane("vine up 4", [fill(0, 6, 3, 14, "stone"), ...[0, 1, 2, 3].map(y => mid(y, 5, 'vine ["vine_direction_bits"=1]'))], 4);
lane("scaffolding up 4", [fill(0, 6, 3, 14, "stone"), ...[0, 1, 2, 3].map(y => mid(y, 5, "scaffolding"))], 4);
for (const [kind, id] of [["wooden", "wooden_door"], ["iron", "iron_door"]]) for (const open of [false, true]) {
  const state = (upper: boolean) => `${id} ["minecraft:cardinal_direction"="east","open_bit"=${open},"upper_block_bit"=${upper}]`;
  lane(`${kind} door, ${open ? "open" : "closed"}`, wall(mid(0, 6, state(false)), mid(1, 6, state(true))));
}
for (const open of [false, true]) lane(`fence gate, ${open ? "open" : "closed"}`, wall(mid(0, 6, `fence_gate ["minecraft:cardinal_direction"="south","open_bit"=${open}]`), mid(1, 6, "air"), mid(2, 6, "air")));
lane("fence", [fill(0, 6, 0, 6, "oak_fence")]);
lane("opening 2 high", wall(mid(0, 6, "air"), mid(1, 6, "air")));
lane("opening 1.5 high", wall(mid(0, 6, "air"), mid(1, 6, 'smooth_stone_slab ["minecraft:vertical_half"="top"]')));
lane("opening 1 high", wall(mid(0, 6, "air")));
for (const block of ["white_carpet", "stone_pressure_plate", "web", "powder_snow", "glass_pane", "barrier", "structure_void", "tallgrass", "sweet_berry_bush", "magma"]) {
  lane(block, block === "magma" ? [fill(-1, 6, -1, 6, block)] : wall(mid(0, 6, block), mid(1, 6, block === "white_carpet" || block === "stone_pressure_plate" ? "air" : block)));
}
lane("water 1 deep", [fill(-1, 6, -1, 8, "water")]);
lane("water 4 deep", [fill(-4, 6, -1, 8, "water")]);
lane("lava 1 deep", [fill(-1, 6, -1, 8, "lava")]);
lane("goal inside a block", [fill(0, goalZ, 1, goalZ, "stone")]);
lane("goal 1 above the floor", [], 1);
lane("goal 3 above the floor", [], 3);

const round = ({x, y, z}: Vector3, x0 = 0) => [x - x0, y, z].map(v => Math.round(v * 100) / 100);
const west = (i: number) => i * 5 + 1;
const say = (tag: string, value: object) => console.log(`${tag} ${JSON.stringify(value)}`);

interface Found { full?: boolean; points?: number; end?: Vector3; error?: string; ms: number }
function navigate(player: SimulatedPlayer, to: Vector3): Found {
  const began = Date.now();
  try {
    const result = player.navigateToLocation(to), path = result.getPath();
    return {full: result.isFullPath, points: path.length, end: path.at(-1), ms: Date.now() - began};
  } catch (error) { return {error: String(error), ms: Date.now() - began}; }
}

async function rooms() {
  for (const [i, {build}] of lanes.entries()) {
    const x = west(i), run = (command: string) => {
      try { dim().runCommand(command.replace("~", String(x)).replace("^", String(x + 2)).replace("|", String(x + 1))); }
      catch (error) { say("NAV_BUILD", {lane: lanes[i]!.name, command, error: String(error)}); }
    };
    run(`fill ${x - 1} -60 0 ${x + 3} ${Y + 5} 15 stone`);
    run(fill(0, 1, 5, 14, "air"));
    build.forEach(run);
  }
  await system.waitTicks(20);
  const players = lanes.map((_, i) => spawnSimulatedPlayer({x: west(i) + 1.5, y: Y, z: 1.5, dimension: dim()}, `N${i}`, GameMode.Adventure));
  await system.waitTicks(20);
  const found = players.map((player, i) => {
    const goal = {x: west(i) + 1.5, y: Y + lanes[i]!.goal, z: goalZ + 0.5};
    return {goal, ...navigate(player, goal)};
  });
  const arrived = players.map(() => false);
  for (let tick = 0; tick < 300; tick++) {
    await system.waitTicks(1);
    players.forEach((player, i) => {
      const {x, y, z} = player.location, {goal} = found[i]!;
      arrived[i] ||= Math.hypot(x - goal.x, z - goal.z) < 0.8 && Math.abs(y - goal.y) < 0.6;
    });
  }
  found.forEach(({goal: _, ...one}, i) => say("NAV_LANE", {lane: lanes[i]!.name, ...one, ...(one.end && {end: round({...one.end, y: one.end.y - Y}, west(i))}), arrived: arrived[i]}));
  for (const player of players) player.disconnect();
}

/** Distances, states of the player, and what a search that is stopped at once leaves behind. */
async function plain() {
  const at = {x: 8.5, y: -60, z: 40.5}, player = spawnSimulatedPlayer({...at, dimension: dim()}, "Far", GameMode.Adventure);
  await system.waitTicks(20);
  const search = (from: Vector3, to: Vector3) => {
    const {end: _, ...found} = navigate(player, to);
    player.stopMoving();
    say("NAV_FAR", {east: to.x - from.x, up: to.y - from.y, north: from.z - to.z, ...found});
  };
  const detour = async (kind: string, around: number, from: Vector3, to: Vector3) => {
    player.teleport(from);
    await system.waitTicks(10);
    const {full, points} = navigate(player, to);
    say("NAV_DETOUR", {kind, around, full, points});
    player.stopMoving();
  };
  for (const [east, north] of [[8, 0], [16, 0], [17, 0], [32, 0], [100, 0], [11, 11], [12, 12], [16, 16], [16, 17]] as const) {
    search(at, {...at, x: at.x + east, z: at.z - north});
    await system.waitTicks(5);
  }
  // A stair of blocks, to tell a limit of the height from one of the distance
  for (let i = 0; i < 24; i++) dim().runCommand(`fill ${10 + (i < 12 ? i : 23 - i)} -60 ${i < 12 ? 44 : 45} ${10 + (i < 12 ? i : 23 - i)} ${-60 + i} ${i < 12 ? 44 : 45} stone`);
  const foot = {x: 9.5, y: -60, z: 44.5};
  player.teleport(foot);
  await system.waitTicks(10);
  for (const step of [7, 11, 14, 15, 16, 17, 20]) search(foot, {x: 10.5 + (step < 12 ? step : 23 - step), y: -59 + step, z: step < 12 ? 44.5 : 45.5});
  // Walls in the open, `around` blocks to either end, with the goal 8 blocks away behind them.
  for (const [i, around] of [2, 4, 6, 7, 8, 9, 10, 12, 16].entries()) {
    const x = 84 + i * 20;
    dim().runCommand(`fill ${x} -60 ${41 - around} ${x} -57 ${39 + around} stone`);
    await detour("wall", around, {x: x - 3.5, y: -60, z: 40.5}, {x: x + 4.5, y: -60, z: 40.5});
  }
  // Two corridors side by side, 1 wide, that join `around` blocks away from the start and the goal.
  let x = 40;
  for (const around of [4, 8, 12, 14, 15, 16, 17, 20, 30]) {
    for (const command of [`fill ${x} -60 58 ${x + around + 2} -57 62 stone`, `fill ${x + 1} -60 59 ${x + 1 + around} -57 59 air`,
      `fill ${x + 1} -60 61 ${x + 1 + around} -57 61 air`, `fill ${x + 1 + around} -60 60 ${x + 1 + around} -57 60 air`]) dim().runCommand(command);
    await detour("corridor", around, {x: x + 1.5, y: -60, z: 59.5}, {x: x + 1.5, y: -60, z: 61.5});
    x += around + 6;
  }
  player.teleport(at);
  await system.waitTicks(10);
  player.lookAtLocation({x: at.x, y: -58.4, z: at.z - 10});
  await system.waitTicks(5);
  const before = {at: round(player.location), look: player.getRotation()};
  const result = navigate(player, {...at, x: at.x + 8});
  player.stopMoving();
  const seen = [];
  for (let tick = 0; tick < 10; tick++) { await system.waitTicks(1); seen.push(round(player.location)); }
  say("NAV_STOP", {full: result.full, before, after: {at: seen.at(-1), look: player.getRotation()}, moved: seen.some(p => p.join() !== before.at.join())});

  // Lying down and sneaking outlast a search, too.
  player.swim();
  await system.waitTicks(5);
  const lying = {before: player.isSwimming, full: navigate(player, {...at, x: at.x + 8}).full};
  player.stopMoving();
  await system.waitTicks(5);
  say("NAV_POSE", {pose: "crawl", ...lying, after: player.isSwimming, moved: round(player.location).join() !== before.at.join()});
  player.stopSwimming();
  await system.waitTicks(5);
  player.isSneaking = true;
  await system.waitTicks(5);
  const low = {before: player.isSneaking, full: navigate(player, {...at, x: at.x + 8}).full};
  player.stopMoving();
  await system.waitTicks(5);
  say("NAV_POSE", {pose: "sneak", ...low, after: player.isSneaking, moved: round(player.location).join() !== before.at.join()});
  player.isSneaking = false;

  // Floors at several heights: the player's height is a 32-bit number, which can end up just under the floor's.
  for (const y of [-40, -3, 1, 5, 6, 9, 17, 33, 48, 65, 100]) {
    dim().runCommand(`fill 8 ${y - 1} 30 24 ${y - 1} 32 stone`);
    player.teleport({x: 9.5, y, z: 31.5});
    await system.waitTicks(20);
    const goal = {x: 17.5, y, z: 31.5}, stood = player.location;
    const plain = navigate(player, goal);
    player.stopMoving();
    await system.waitTicks(5);
    // Lifted for the search alone
    player.isSneaking = true;
    await system.waitTicks(5);
    player.teleport({...stood, y: stood.y + 0.01});
    const lifted = navigate(player, goal);
    player.stopMoving();
    player.teleport(stood);
    const ground = [player.isOnGround], places = new Set<string>();
    for (let tick = 0; tick < 5; tick++) { await system.waitTicks(1); ground.push(player.isOnGround); places.add(Object.values(player.location).join()); }
    say("NAV_HEIGHT", {y, under: stood.y < y, full: plain.full, points: plain.points, lifted: {full: lifted.full, points: lifted.points},
      after: {ground: ground.every(Boolean), sneaking: player.isSneaking, moved: places.size > 1 || !places.has(Object.values(stood).join())}});
    player.isSneaking = false;
  }

  player.teleport({...at, x: at.x + 20});
  say("NAV_STATE", {state: "in the tick of a teleport", ...navigate(player, {...at, x: at.x + 28})});
  player.stopMoving();
  for (const wait of [1, 2, 3, 5]) {
    player.teleport(at);
    await system.waitTicks(20);
    player.teleport({...at, x: at.x + 20});
    await system.waitTicks(wait);
    say("NAV_STATE", {state: `${wait} ticks after a teleport`, ground: player.isOnGround, ...navigate(player, {...at, x: at.x + 28})});
    player.stopMoving();
  }
  player.teleport({...at, y: -50});
  await system.waitTicks(3);
  say("NAV_STATE", {state: "falling", ground: player.isOnGround, ...navigate(player, {...at, x: at.x + 8})});
  player.stopMoving();
  await system.waitTicks(40);
  player.disconnect();
}

system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:paths") return;
  try { await rooms(); await plain(); console.log("NAV_DONE"); } catch (error) { console.log(`NAV_FAILED ${String(error)} ${(error as Error).stack}`); }
});
