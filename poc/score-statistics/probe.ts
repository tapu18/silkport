// What Bedrock shows of a player's damage and jumps, to compare with Java's statistics (#2055).
import { ButtonState, GameMode, InputButton, ItemStack, system, world, type EntityDamageCause, type EquipmentSlot, type Player } from "@minecraft/server";
import { spawnSimulatedPlayer, type SimulatedPlayer } from "@minecraft/server-gametest";
import { damageAt, damageNames, damageTrials, HELD_TICKS, jumpAt, jumpBlocks, jumpTrials, type JumpTrial } from "./trials.ts";

const round = (value: number) => Math.round(value * 1000) / 1000;
type Hits = {before: number[]; after: number[]; health: number};
const hits = new Map<string, Hits>();
/** `dry`: left the ground while jumping, outside water. */
type Jumps = {button: number; edges: number; takeoffs: number; both: number; dry: number};
const jumps = new Map<string, Jumps & {ground: boolean; y: number; jumping: boolean}>();

world.beforeEvents.entityHurt.subscribe(({hurtEntity, damage}) => { hits.get((hurtEntity as Player).name)?.before.push(round(damage)); });
world.afterEvents.entityHurt.subscribe(({hurtEntity, damage}) => { hits.get((hurtEntity as Player).name)?.after.push(round(damage)); });
world.afterEvents.entityHealthChanged.subscribe(({entity, oldValue, newValue}) => {
  const hit = hits.get((entity as Player).name);
  if (hit && newValue < oldValue) hit.health = round(hit.health + oldValue - newValue);
});
world.afterEvents.playerButtonInput.subscribe(({player, button, newButtonState}) => {
  const jump = jumps.get(player.name);
  if (jump && button === InputButton.Jump && newButtonState === ButtonState.Pressed) jump.button++;
});

system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "je2be:score_statistics") return;
  try {
    const dimension = world.getDimension("overworld");
    dimension.runCommand("difficulty normal");
    dimension.runCommand("gamerule domobspawning false");
    // `fill` places nothing, without an error, while one of its chunks is not loaded.
    for (const block of jumpBlocks()) for (let t = 0; ; t++) {
      let placed = 0;
      try { placed = dimension.runCommand(block.replace("SLIME", "slime").replace("SLAB", "oak_slab")).successCount; } catch { /* not loaded */ }
      if (placed) break;
      if (t === 400) throw Error("not placed: " + block);
      await system.waitTicks(1);
    }
    const spawn = (name: string, [x, y, z]: [number, number, number], mode: GameMode) => spawnSimulatedPlayer({x, y, z, dimension}, name, mode);
    const D = Object.fromEntries(damageNames.map(name => [name, spawn(`damage ${name}`, damageAt(name), name === "creative" ? GameMode.Creative : GameMode.Survival)])) as Record<string, SimulatedPlayer>;
    const J = Object.fromEntries(jumpTrials.map(name => [name, spawn(`jump ${name}`, jumpAt(name), name === "creative" ? GameMode.Creative : GameMode.Survival)])) as Record<JumpTrial, SimulatedPlayer>;
    // The spawn drops the fractions, which would put a player into the wall around the water.
    const place = (player: SimulatedPlayer, [x, y, z]: [number, number, number]) => player.teleport({x, y, z});
    await system.waitTicks(5);
    for (const name of damageNames) place(D[name]!, damageAt(name));
    for (const name of jumpTrials) place(J[name], jumpAt(name));
    await system.waitTicks(65);
    for (const [name, {armor, effect}] of Object.entries(damageTrials)) {
      const worn = D[name]!.getComponent("minecraft:equippable")!;
      if (armor) for (const [slot, piece] of [["Head", "helmet"], ["Chest", "chestplate"], ["Legs", "leggings"], ["Feet", "boots"]]) worn.setEquipment(slot as EquipmentSlot, new ItemStack(`minecraft:diamond_${piece}`));
      if (effect) D[name]!.addEffect(effect[0], 20000, {amplifier: effect[1]});
    }
    const [cx, cy, cz] = damageAt("by_cow"), cow = dimension.spawnEntity("minecraft:cow", {x: cx, y: cy, z: cz + 3});
    await system.waitTicks(5);
    for (const name of damageNames) hits.set(`damage ${name}`, {before: [], after: [], health: 0});
    for (const name of jumpTrials) jumps.set(`jump ${name}`, {button: 0, edges: 0, takeoffs: 0, both: 0, dry: 0, ground: J[name].isOnGround, y: J[name].location.y, jumping: false});
    const watch = system.runInterval(() => {
      for (const name of jumpTrials) {
        const player = J[name], seen = jumps.get(player.name)!, {isOnGround: ground, isJumping: jumping, isInWater: water, location: {y}} = player;
        const takeoff = seen.ground && !ground && y > seen.y + 0.1;
        if (takeoff) seen.takeoffs++;
        if (takeoff && jumping) seen.both++;
        if (takeoff && jumping && !water) seen.dry++;
        if (jumping && !seen.jumping) seen.edges++;
        Object.assign(seen, {ground, y, jumping});
      }
    }, 1);
    for (const [name, {amounts, cause, by}] of Object.entries(damageTrials)) for (const amount of amounts) D[name]!.applyDamage(amount, {cause: cause as EntityDamageCause, ...(by && {damagingEntity: cow})});
    D.kill!.runCommand("kill @s");
    const up = (player: SimulatedPlayer, [x, y, z]: [number, number, number], height: number) => player.teleport({x, y: y + height, z});
    up(D.fall!, damageAt("fall"), 10);
    up(J.drop, jumpAt("drop"), 3);
    up(J.slime, jumpAt("slime"), 6);
    J.jump_boost.addEffect("jump_boost", 20000, {amplifier: 2});
    J.levitation.addEffect("levitation", 20, {amplifier: 5});
    J.step_up.move(0, 1);
    for (const name of ["once", "three", "low_ceiling", "jump_boost", "creative"] as const) J[name].jump();
    for (let tick = 0; tick < HELD_TICKS; tick++) {
      J.held.jump();
      J.water.jump();
      if (tick === 20 || tick === 40) J.three.jump();
      await system.waitTicks(1);
    }
    J.step_up.stopMoving();
    await system.waitTicks(60);
    system.clearRun(watch);
    const out: Record<string, unknown> = {};
    for (const [name, hit] of hits) out[name] = hit;
    for (const [name, {button, edges, takeoffs, both, dry}] of jumps) out[name] = {button, edges, takeoffs, both, dry};
    for (const [name, value] of Object.entries(out)) console.warn("STATISTIC " + JSON.stringify({name, value}));
    console.warn("STATISTIC_DONE " + JSON.stringify({stepped: J.step_up.location.y, water: dimension.getBlock(J.water.location)?.typeId, ceiling: dimension.getBlock({x: jumpAt("low_ceiling")[0], y: -58, z: jumpAt("low_ceiling")[2]})?.typeId}));
  } catch (error) { console.warn("STATISTIC_DONE ERROR " + error + (error as Error).stack); }
});
