// `scriptevent probe:molang_start` を受けて、状態を変え、スクリプトの値と、Molang から届いた値が変わる tick を記録する（#1632）。
import { EntityComponentTypes, EquipmentSlot, GameMode, ItemStack, system, world, type Entity, type Vector3 } from "@minecraft/server";
import { spawnSimulatedPlayer, type SimulatedPlayer } from "@minecraft/server-gametest";

const say = (tag: string, value: object) => console.log(`${tag} ${JSON.stringify(value)}`);
const dim = () => world.getDimension("overworld");
const ROUNDS = 6;
const blockAt = ({x, y, z}: Vector3) => dim().getBlock({x, y, z})?.typeId.replace(/^minecraft:(flowing_)?/, "");

/** The nearest value that scripts can read. Without one there is nothing here, and the change itself is the reference. */
const scriptValue: Record<string, (entity: any) => boolean> = {
  gliding: player => player.isGliding,
  in_water: entity => entity.isInWater,
  sneaking: player => player.isSneaking,
  on_fire: entity => entity.hasComponent(EntityComponentTypes.OnFire),
  has_target: entity => entity.target !== undefined,
};

const events: {id: string; name: string; on: boolean; tick: number}[] = [];
system.afterEvents.scriptEventReceive.subscribe(({id, message, sourceEntity}) => {
  if (id !== "probe:molang" || !sourceEntity) return;
  const [name, on] = message.split(" ");
  events.push({id: sourceEntity.id, name: name!, on: on === "true", tick: system.currentTick});
});

/** Changes a state, and reports after how many ticks each way of reading it follows. A tick is one run of a runInterval. */
async function change(who: string, entity: Entity, name: string, on: boolean, act: () => void) {
  const start = system.currentTick, from = events.length, row: Record<string, unknown> = {who, state: name, on};
  act();
  const read: Record<string, () => boolean> = {tag: () => entity.hasTag(`seen_${name}`), property: () => entity.getProperty(`probe:${name}`) === true};
  if (scriptValue[name]) read.script = () => scriptValue[name]!(entity);
  for (let i = 0; i <= 40; i++) {
    for (const [way, value] of Object.entries(read)) if (!(way in row) && value() === on) row[way] = system.currentTick - start;
    const event = events.slice(from).find(event => event.id === entity.id && event.name === name && event.on === on);
    if (event) row.event ??= event.tick - start;
    if ("tag" in row && "property" in row && "event" in row && (!scriptValue[name] || "script" in row)) break;
    await system.waitTicks(1);
  }
  say("MOLANG_ROW", row);
  return {start, row};
}
/** Not a multiple of anything, so that a state which is only looked at now and then shows. */
const rest = (round: number) => system.waitTicks(7 + round % 4);

const pools = {water: {x: 8, y: -58, z: 8}, lava: {x: 16, y: -58, z: 8}, fire: {x: 24, y: -58, z: 8}};
const center = ({x, y, z}: Vector3, up = 0.1) => ({x: x + 0.5, y: y + up, z: z + 0.5});
const dry = center({x: 8, y: -58, z: 20});

async function build() {
  const run = (command: string) => { if (!dim().runCommand(command).successCount) say("MOLANG_BUILD", {command}); };
  run("fill 0 -60 0 47 -59 31 stone");
  for (const [block, {x, y, z}] of Object.entries(pools)) if (block !== "fire") {
    run(`fill ${x - 2} ${y} ${z - 2} ${x + 2} ${y + 2} ${z + 2} glass`);
    run(`fill ${x - 1} ${y} ${z - 1} ${x + 1} ${y + 2} ${z + 1} ${block}`);
  }
  await system.waitTicks(20);
  for (const [block, pos] of Object.entries(pools)) if (block !== "fire" && blockAt(pos) !== block) say("MOLANG_BUILD", {block, is: blockAt(pos)});
}

async function player() {
  const sim: SimulatedPlayer = spawnSimulatedPlayer({...dry, dimension: dim()}, "Watched", GameMode.Survival);
  await system.waitTicks(20);
  sim.addEffect("fire_resistance", 100_000, {showParticles: false});
  sim.addEffect("resistance", 100_000, {amplifier: 255, showParticles: false});
  const equipment = sim.getComponent(EntityComponentTypes.Equippable)!;
  equipment.setEquipment(EquipmentSlot.Chest, new ItemStack("minecraft:elytra"));
  const go = (to: Vector3) => () => { sim.teleport(to); };
  for (let round = 0; round < ROUNDS; round++) {
    for (const [name, pool] of [["in_water", pools.water], ["in_lava", pools.lava]] as const) {
      await change("player", sim, name, true, go(center(pool)));
      await rest(round);
      await change("player", sim, name, false, go(dry));
      await rest(round);
    }
    for (const on of [true, false]) { await change("player", sim, "sneaking", on, () => { sim.isSneaking = on; }); await rest(round); }
    equipment.setEquipment(EquipmentSlot.Offhand, new ItemStack("minecraft:shield"));
    await system.waitTicks(10);
    for (const on of [true, false]) { await change("player", sim, "blocking", on, () => { sim.isSneaking = on; }); await rest(round); }
    equipment.setEquipment(EquipmentSlot.Offhand);
    sim.teleport({...dry, y: 40});
    await system.waitTicks(5);
    await change("player", sim, "gliding", true, () => { if (!sim.glide()) say("MOLANG_NOTE", {glide: false}); });
    await rest(round);
    await change("player", sim, "gliding", false, () => sim.stopGliding());
    sim.teleport(dry);
    await system.waitTicks(10);
  }
  say("MOLANG_PLAYER", {type: sim.typeId, tags: sim.getTags()});
  sim.disconnect();
}

async function standIn() {
  const entity = dim().spawnEntity("probe:stand_in" as any, dry);
  await system.waitTicks(20);
  for (let round = 0; round < ROUNDS; round++) {
    for (const [name, pool] of [["in_water", pools.water], ["in_lava", pools.lava]] as const) {
      await change("stand_in", entity, name, true, () => entity.teleport(center(pool)));
      await rest(round);
      await change("stand_in", entity, name, false, () => entity.teleport(dry));
      entity.extinguishFire();
      await rest(round);
    }
    await change("stand_in", entity, "on_fire", true, () => { entity.setOnFire(20, false); });
    await rest(round);
    await change("stand_in", entity, "on_fire", false, () => { entity.extinguishFire(false); });
    await rest(round);
  }
  entity.remove();
}

/** Two hunters far apart, each with its own prey, so that a report which mixes them up shows. */
async function hunters() {
  const reports: {tick: number; who: string; id: string}[] = [];
  const listener = system.afterEvents.scriptEventReceive.subscribe(({id, sourceEntity}) => {
    if (id === "probe:hunter" || id === "probe:prey") reports.push({tick: system.currentTick, who: id.slice(6), id: sourceEntity?.id ?? "none"});
  });
  const spots = [6, 36].map(x => ({x: x + 0.5, y: -58, z: 27.5}));
  const all = spots.map(at => dim().spawnEntity("probe:hunter" as any, at));
  await system.waitTicks(20);
  for (let round = 0; round < ROUNDS; round++) {
    const names = new Map(all.map((hunter, i) => [hunter.id, `hunter${i}`])), cows: Entity[] = [];
    reports.length = 0;
    const {start, row} = await change("hunter", all[0]!, "has_target", true, () => { spots.forEach((at, i) => {
      const cow = dim().spawnEntity("minecraft:cow", {...at, x: at.x + 2}, {initialPersistence: true}); // The player goes far enough up for others to despawn
      cows.push(cow);
      names.set(cow.id, `cow${i}`);
    }); });
    await system.waitTicks(20);
    const truth = all.map(hunter => names.get((hunter as any).target?.id));
    // The two commands of one report run one after the other.
    const pairs = new Set<string>(), ticks = reports.map(({tick}) => tick);
    for (let i = 0; i + 1 < reports.length; i += 2) pairs.add(`${reports[i]!.who}:${names.get(reports[i]!.id)} ${reports[i + 1]!.who}:${names.get(reports[i + 1]!.id)}`);
    const first = reports.find(({id}) => names.get(id) === "cow0")!.tick - start - (row.script as number);
    const gaps = new Set([...new Set(ticks)].map((tick, i, all) => tick - (all[i - 1] ?? tick - 1)));
    say("MOLANG_PAIRS", {truth, pairs: [...pairs].sort(), afterScript: first, gaps: [...gaps]});
    await change("hunter", all[0]!, "has_target", false, () => cows.forEach(cow => cow.remove()));
    await rest(round);
  }
  system.afterEvents.scriptEventReceive.unsubscribe(listener);
  all.forEach(hunter => hunter.remove());
}

system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:molang_start") return;
  try {
    await build();
    await Promise.all([hunters(), standIn(), player()]);
    console.log("MOLANG_DONE");
  } catch (error) { console.log(`MOLANG_FAILED ${String(error)} ${(error as Error).stack}`); }
});
