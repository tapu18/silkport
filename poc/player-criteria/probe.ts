// What scripts read of the player state behind Java's read-only score criteria, and how long BDS keeps it over a death (#2052).
import { BlockVolume, EquipmentSlot, GameMode, ItemStack, system, world, type EntityComponentTypeMap, type Player } from "@minecraft/server";
import { spawnSimulatedPlayer, type SimulatedPlayer } from "@minecraft/server-gametest";

const overworld = () => world.getDimension("overworld");
const ticks = (count: number) => new Promise<void>(resolve => system.runTimeout(resolve, count));
const emit = (name: string, value: unknown) => console.log("CRITERIA " + JSON.stringify({name, value}));
const round = (value: number | undefined) => value === undefined ? null : Math.round(value * 1000) / 1000;

let next = 0;
async function player(): Promise<SimulatedPlayer> {
  const index = next++;
  const spawned = spawnSimulatedPlayer({x: 4.5 + index % 7 * 8, y: -60, z: 8.5 + Math.floor(index / 7) * 16, dimension: overworld()}, `State${index}`, GameMode.Survival);
  await ticks(25);
  return spawned;
}
const state = (p: Player) => ({
  health: round(p.getComponent("minecraft:health")?.currentValue), food: round(p.getComponent("minecraft:player.hunger")?.currentValue),
  level: p.level, armor: round(p.getComponent("minecraft:equippable")?.totalArmor),
});
const damaged: Record<string, number[]> = {}, added: Record<string, number> = {};

async function health() {
  const p = await player();
  const steps: [string, () => unknown][] = [
    ["applyDamage 3", () => p.applyDamage(3)], ["applyDamage 0.5", () => p.applyDamage(0.5)], ["applyDamage 0.6", () => p.applyDamage(0.6)],
    ["absorption 0", () => p.addEffect("absorption", 1200, {amplifier: 0})], ["applyDamage 1 with absorption", () => p.applyDamage(1)],
    ["applyDamage 2 with absorption", () => p.applyDamage(2)], ["applyDamage 3 with absorption", () => p.applyDamage(3)],
    ["removeEffect absorption", () => p.removeEffect("absorption")], ["setCurrentValue 7.25", () => p.getComponent("minecraft:health")!.setCurrentValue(7.25)],
  ];
  for (const [name, act] of steps) {
    damaged[p.id] = [];
    act();
    const now = state(p).health;
    await ticks(15);
    emit(`health: ${name}`, {now, later: state(p).health, effect: p.getEffect("absorption")?.amplifier ?? null, reported: damaged[p.id]!.map(round)});
  }
  p.disconnect();
}

/** What is left of an absorption that is given again: each hit takes 1 until the health falls. */
async function renewed() {
  const give = (amplifier: number, duration: number) => (p: Player) => p.addEffect("absorption", duration, {amplifier});
  const cases: [string, ((p: Player) => unknown)[]][] = [
    ["once", []], ["longer", [give(0, 2400)]], ["same", [give(0, 1200)]], ["shorter", [give(0, 300)]], ["stronger", [give(1, 1200)]],
    ["longer twice", [give(0, 2400), give(0, 3600)]], ["command", [p => p.runCommand("effect @s absorption 120 0 true")]],
    ["removed first", [p => p.removeEffect("absorption"), give(0, 1200)]],
  ];
  await Promise.all(cases.map(async ([name, again]) => {
    const p = await player();
    added[p.id] = 0;
    give(0, 1200)(p);
    await ticks(2);
    p.applyDamage(3);
    await ticks(12);
    const before = p.getEffect("absorption")!.duration;
    for (const act of again) { act(p); await ticks(2); }
    const longer = p.getEffect("absorption")!.duration > before;
    let left = 0;
    for (; left < 20; left++) { p.applyDamage(1); await ticks(12); if (state(p).health! < 20) break; }
    emit(`absorption 4, 3 taken, ${name}`, {left, longer, events: added[p.id]});
    p.disconnect();
  }));
}

async function food() {
  const p = await player(), hunger = p.getComponent("minecraft:player.hunger")!, seen: number[] = [];
  p.getComponent("minecraft:player.saturation")!.setCurrentValue(0);
  p.addEffect("hunger", 60, {amplifier: 200});
  for (let i = 0; i < 60; i++) { await ticks(1); const value = hunger.currentValue; if (seen.at(-1) !== value) seen.push(value); }
  emit("food: whole numbers going down", {start: seen[0], whole: seen.every(Number.isInteger), fell: seen.at(-1)! < seen[0]!});
  hunger.setCurrentValue(6);
  p.addEffect("saturation", 1, {amplifier: 2});
  await ticks(3);
  emit("food: 6 then saturation 2 for a tick", state(p).food);
  p.disconnect();
}

async function air() {
  const p = await player(), {x, y, z} = p.location, dim = overworld();
  const [bx, by, bz] = [x, y + 0.01, z].map(Math.floor) as [number, number, number];
  dim.fillBlocks(new BlockVolume({x: bx - 1, y: by, z: bz - 1}, {x: bx + 1, y: by + 3, z: bz + 1}), "minecraft:glass");
  dim.fillBlocks(new BlockVolume({x: bx, y: by, z: bz}, {x: bx, y: by + 2, z: bz}), "minecraft:water");
  p.teleport({x: bx + 0.5, y: by, z: bz + 0.5});
  const read = () => {
    const breathable = p.getComponent("minecraft:breathable" as keyof EntityComponentTypeMap) as Record<string, unknown> | undefined;
    if (!breathable) return null;
    return Object.fromEntries(["totalSupply", "suffocateTime", "inhaleTime"].map(key => [key, breathable[key]]));
  };
  const before = read();
  await ticks(200);
  const under = read(), healthy = state(p).health === 20, wet = [p.isInWater, overworld().getBlock(p.getHeadLocation())?.typeId, world.getDifficulty()];
  await ticks(200);
  emit("air: breathable component before, after 10 s under water and while drowning", {before, under, wet, healthy, drowning: read(), hurt: state(p).health! < 20});
  emit("air: component IDs of a player", p.getComponents().map(({typeId}) => typeId).sort());
  p.disconnect();
}

async function armor() {
  const p = await player(), worn = p.getComponent("minecraft:equippable")!, values: Record<string, number[]> = {};
  const slots = {helmet: EquipmentSlot.Head, chestplate: EquipmentSlot.Chest, leggings: EquipmentSlot.Legs, boots: EquipmentSlot.Feet};
  for (const material of ["leather", "chainmail", "copper", "iron", "golden", "diamond", "netherite"]) {
    values[material] = Object.entries(slots).map(([piece, slot]) => {
      worn.setEquipment(slot, new ItemStack(`minecraft:${material}_${piece}`));
      const {totalArmor} = worn;
      worn.setEquipment(slot);
      return totalArmor;
    });
  }
  worn.setEquipment(EquipmentSlot.Head, new ItemStack("minecraft:turtle_helmet"));
  values.turtle_helmet = [worn.totalArmor];
  emit("armor: totalArmor of helmet, chestplate, leggings, boots", values);
  p.disconnect();
}

async function experience() {
  const p = await player();
  p.addLevels(2);
  for (let i = 0; i < 3; i++) overworld().spawnEntity("minecraft:xp_orb", p.location);
  await ticks(60);
  emit("xp: 2 levels then 3 orbs", {total: p.getTotalXp(), level: p.level, points: p.xpEarnedAtCurrentLevel});
  p.disconnect();
}

async function death() {
  const p = await player(), trace: object[] = [];
  const note = (at: string) => { const now = state(p); if (JSON.stringify(now) !== JSON.stringify((trace.at(-1) as {state?: object})?.state)) trace.push({at, state: now}); };
  p.addLevels(3);
  p.getComponent("minecraft:player.hunger")!.setCurrentValue(12);
  p.getComponent("minecraft:equippable")!.setEquipment(EquipmentSlot.Chest, new ItemStack("minecraft:iron_chestplate"));
  await ticks(2);
  note("alive");
  p.kill();
  note("after kill()");
  for (let i = 0; i < 30; i++) { await ticks(1); note("dead"); }
  // The player must not pick up the experience it dropped.
  const clear = () => { for (const orb of overworld().getEntities({type: "minecraft:xp_orb", location: p.location, maxDistance: 16})) orb.remove(); };
  clear();
  p.respawn();
  note("after respawn()");
  for (let i = 0; i < 30; i++) { clear(); await ticks(1); note("respawned"); }
  emit("death", trace);
  p.disconnect();
}

world.afterEvents.effectAdd.subscribe(({entity}) => { if (entity.id in added) added[entity.id]!++; });
world.afterEvents.entityHurt.subscribe(({hurtEntity, damage}) => { damaged[hurtEntity.id]?.push(damage); });
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "je2be:criteria_probe") return;
  await Promise.all([health, renewed, food, air, armor, experience].map(run => run().catch(error => emit(`error ${run.name}`, String(error)))));
  await death().catch(error => emit("error death", String(error)));
  emit("done", true);
});
