// `scriptevent probe:run` を受けて、使用頻度の低い Java の命令の受け皿を BE で試す（#388）。
// 変換後のランタイムと同じ経路で確かめるため、コマンドは Script の runCommand で実行する。
import { BlockVolume, EntityWaypoint, EquipmentSlot, GameMode, ItemStack, LocationWaypoint, WaypointTexture, system, world, type Entity, type Player } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import { ActionFormData, uiManager } from "@minecraft/server-ui";

const dim = () => world.getDimension("overworld");
const P = "Probe";
const say = (key: string, value: unknown) => console.log(`LOWFREQ ${JSON.stringify({ key, value })}`);
const attempt = (f: () => unknown): unknown => {
  try { return { ok: true, value: f() ?? null }; } catch (e) { return { ok: false, error: String(e).split("\n")[0]!.slice(0, 200) }; }
};
/** 成功なら successCount、構文エラーなどの例外なら文字列 */
const run = (command: string): number | string => {
  try { return dim().runCommand(command).successCount; } catch (e) { return String(e).replace(/^CommandError: (Error occurred with parsing command params: )?/, "").trim().slice(0, 160); }
};
const commands = (key: string, list: string[]) => say(key, Object.fromEntries(list.map(c => [c, run(c)])));
const round = (n: number) => Math.round(n * 100) / 100;
const summon = (type: string, tag: string, x: number, z: number): Entity => {
  const e = dim().spawnEntity(type as "minecraft:pig", { x, y: -60, z });
  e.addTag(tag);
  return e;
};

async function probe(): Promise<void> {
  const player = spawnSimulatedPlayer({ x: 8.5, y: -59, z: 8.5, dimension: dim() }, P, GameMode.Creative) as unknown as Player;
  await system.waitTicks(40);
  const pigs = [0, 1, 2].map(i => summon("minecraft:pig", "spread", 2.5 + i * 2, 2.5));

  // 1. Java の命令名が BE にあるか
  commands("heads", [
    "worldborder get", "tick query", "tick freeze", "trigger x", "dialog show @a a:b", "waypoint list", "swing @a", "stopwatch create a:b",
    "fillbiome 0 -60 0 1 -60 1 plains", "posteffect list @p", "defaultgamemode survival", "teammsg hi", "tm hi", "difficulty",
  ]);

  // 2. time・weather・difficulty
  commands("time", [
    "time set 1000", "time set day", "time set minecraft:day", "time set noon", "time set night", "time set midnight", "time add 100", "time add -100",
    "time query time", "time query daytime", "time query gametime", "time query day", "time query minecraft:day", "time pause", "time resume", "time rate 2",
    "time of minecraft:overworld add 1", "time of minecraft:overworld pause", "time of minecraft:overworld resume", "time of minecraft:overworld query time", "time of minecraft:the_end query time", "time set no:marker",
  ]);
  const clock = (name: string) => attempt(() => { const c = world.getClock(name); return { name: c.name, paused: c.isPaused, markers: c.timeMarkers.map(m => ({ name: m.name, time: m.time, period: m.period })) }; });
  say("clocks", Object.fromEntries(["minecraft:overworld", "minecraft:the_end", "minecraft:the_nether", "minecraft:day"].map(n => [n, clock(n)])));
  const daytime = () => ({ absolute: world.getAbsoluteTime(), timeOfDay: world.getTimeOfDay(), day: world.getDay() });
  world.setAbsoluteTime(30_000);
  const set = daytime();
  // Java と同じ起点（30000 = 2 日目の noon ちょうど）から、時刻名で設定した後の合計時刻
  const markers = Object.fromEntries(["minecraft:noon", "minecraft:day", "minecraft:midnight", "day", "noon"].map(marker => {
    world.setAbsoluteTime(30_000);
    return [marker, [run(`time set ${marker}`), world.getAbsoluteTime()]];
  }));
  world.setAbsoluteTime(30_000);
  // 時計を止める：gamerule と WorldClock.isPaused
  world.gameRules.doDayLightCycle = false;
  await system.waitTicks(1);
  const ruleBefore = world.getAbsoluteTime();
  await system.waitTicks(10);
  const ruleDelta = world.getAbsoluteTime() - ruleBefore;
  world.gameRules.doDayLightCycle = true;
  await system.waitTicks(1);
  const runBefore = world.getAbsoluteTime();
  await system.waitTicks(10);
  const runDelta = world.getAbsoluteTime() - runBefore;
  say("daytime", { set, markers, ruleDelta, runDelta });
  const paused: Record<string, unknown> = {};
  for (const name of ["minecraft:overworld", "minecraft:the_end"]) {
    try {
      const c = world.getClock(name);
      c.isPaused = true;
      await system.waitTicks(1);
      const before = c.time, abs = world.getAbsoluteTime();
      await system.waitTicks(10);
      paused[name] = { paused: c.isPaused, clockDelta: c.time - before, absoluteDelta: world.getAbsoluteTime() - abs };
      c.isPaused = false;
    } catch (e) { paused[name] = String(e).split("\n")[0]; }
  }
  say("clockPause", paused);
  commands("weather", ["weather rain", "weather rain 100", "weather thunder 100", "weather clear 100", "weather clear", "weather query"]);
  say("difficulty", (["peaceful", "easy", "normal", "hard"] as const).map(d => [d, run(`difficulty ${d}`), run(`difficulty ${d}`), world.getDifficulty()]));
  run("difficulty easy");
  // peaceful で消えるので、難易度を試した後に出す
  const zombie = summon("minecraft:zombie", "z", 12.5, 2.5);
  await system.waitTicks(5);

  // 3. stopsound
  commands("stopsound", [
    `stopsound ${P}`, `stopsound ${P} random.orb`, `stopsound ${P} no.such.sound`, `stopsound ${P} minecraft:block.note_block.bell`, `stopsound ${P} master`, `stopsound ${P} * random.orb`,
    "stopsound @a[name=nobody]", "stopsound @e[tag=spread]",
  ]);
  say("soundInstance", attempt(() => { const s = player.playSound("random.orb"); s.stop(); return { event: s.soundEventId }; }));
  say("stopMusic", attempt(() => player.stopMusic()));

  // 4. me・msg
  commands("messages", [`msg ${P} hi`, `tell ${P} hi`, `w ${P} hi`, `msg ${P} pigs @e[tag=spread]`, "msg @a[name=nobody] hi", "msg @e[tag=spread] hi", "me hi", "me sees @e[tag=spread]"]);

  // 5. spreadplayers
  // 散る先は乱数で決まるため、座標そのものではなく、満たす条件を記録する
  const at = (cx = 24, cz = 24, distance = 0, range = 10) => {
    const to = pigs.map(p => p.location);
    const gaps = to.flatMap((a, i) => to.slice(i + 1).map(b => Math.hypot(a.x - b.x, a.z - b.z)));
    return {
      inRange: to.every(p => Math.abs(p.x - cx) <= range + 1 && Math.abs(p.z - cz) <= range + 1), apart: gaps.every(gap => gap >= distance - 1), stacked: gaps.every(gap => gap === 0),
      centered: to.every(p => Math.abs(p.x % 1) === 0.5 && Math.abs(p.z % 1) === 0.5), y: [...new Set(to.map(p => round(p.y)))],
    };
  };
  const spread: Record<string, unknown> = {};
  for (const [c, distance, range] of [
    ["spreadplayers 24 24 3 10 @e[tag=spread]", 3, 10], ["spreadplayers 24 24 3 10 false @e[tag=spread]"], ["spreadplayers 24 24 3 10 under 0 false @e[tag=spread]"], ["spreadplayers 24 24 3 10 @e[tag=spread] 0", 3, 10],
    ["spreadplayers 24.5 24.5 0.5 5.5 @e[tag=spread]", 0.5, 6], ["spreadplayers 24 24 0 5 @e[tag=spread]", 0, 5], ["spreadplayers 24 24 5 5 @e[tag=spread]"], ["spreadplayers 24 24 9 10 @e[tag=spread]"], ["spreadplayers 24 24 0 1 @e[tag=nobody]"],
  ] as [string, number?, number?][]) { const result = run(c); spread[c] = range === undefined ? result : { result, at: at(24, 24, distance, range) }; }
  // 屋根がある所：Java の under は屋根の下に置ける
  run("fill 40 -50 40 56 -50 56 stone");
  spread.roof = { result: run("spreadplayers 48 48 1 4 @e[tag=spread]"), at: at(48, 48, 1, 4) };
  spread.roofMaxHeight = { result: run("spreadplayers 48 48 1 4 @e[tag=spread] -55"), at: at(48, 48, 1, 4) };
  say("spreadplayers", spread);
  say("topmost", attempt(() => [dim().getTopmostBlock({ x: 48, z: 48 })?.location.y, dim().getTopmostBlock({ x: 48, z: 48 }, -55)?.location.y]));

  // 6. enchant
  const hand = () => player.getComponent("minecraft:equippable")!.getEquipmentSlot(EquipmentSlot.Mainhand);
  const enchants = () => hand().getItem()?.getComponent("minecraft:enchantable")?.getEnchantments().map(e => [e.type.id, e.level]) ?? null;
  const enchant: Record<string, unknown> = {};
  for (const c of [
    `enchant ${P} sharpness 3`, `enchant ${P} minecraft:sharpness 3`, `enchant ${P} sharpness`, `enchant ${P} sharpness 6`, `enchant ${P} protection 1`, `enchant ${P} sweeping_edge 1`, `enchant ${P} sweeping 1`,
    "enchant @e[tag=z] sharpness 1",
  ]) { hand().setItem(new ItemStack("minecraft:iron_sword")); enchant[c] = { result: run(c), item: enchants() }; }
  hand().setItem(undefined);
  enchant.emptyHand = run(`enchant ${P} sharpness 1`);
  run("replaceitem entity @e[tag=z] slot.weapon.mainhand 0 iron_sword");
  enchant.zombieWithSword = run("enchant @e[tag=z] sharpness 1");
  enchant.zombieEquippable = attempt(() => zombie.getComponent("minecraft:equippable") !== undefined);
  say("enchant", enchant);

  // 7. locate
  commands("locate", ["locate biome plains", "locate biome minecraft:plains", "locate biome desert", "locate structure village", "locate structure minecraft:village", "locate structure minecraft:village_plains", "locate structure stronghold", "locate poi minecraft:home"]);
  say("biome", attempt(() => ({ at: dim().getBiome({ x: 0, y: -60, z: 0 }).id, contains: dim().containsBiomes(new BlockVolume({ x: 0, y: -60, z: 0 }, { x: 15, y: -60, z: 15 }), { includeBiomes: ["minecraft:plains"] }, true) })));

  // 8. place
  commands("place", [
    "place feature minecraft:oak 4 -60 30", "place feature oak_tree_feature 4 -60 30", "place feature minecraft:oak_tree_feature 4 -60 30", "place featurerule minecraft:overworld_surface_oak_tree_feature_rule 4 -60 30",
    "place structure minecraft:village_plains 100 -60 100", "place structure minecraft:trial_chambers 32 -40 32", "place structure minecraft:igloo 4 -60 30",
    "place jigsaw minecraft:trial_chambers/chamber/end minecraft:entrance 1 20 -60 60", "place template minecraft:igloo/top 4 -60 40",
  ]);
  say("placeApi", {
    java: attempt(() => dim().placeFeature("minecraft:oak", { x: 4, y: -60, z: 30 }, true)),
    unknown: attempt(() => dim().placeFeature("minecraft:no_such", { x: 4, y: -60, z: 30 }, true)),
    // 部品の選び方と向きは乱数で決まり、置いた範囲は実行ごとに変わる。座標ではなく、広がりのある範囲が返ったかを記録する
    jigsaw: attempt(() => {
      const { min, max } = world.structureManager.placeJigsawStructure("minecraft:trial_chambers", dim(), { x: 32, y: -40, z: 32 });
      return { placed: max.x > min.x && max.y > min.y && max.z > min.z };
    }),
    jigsawUnknown: attempt(() => world.structureManager.placeJigsawStructure("minecraft:village_plains", dim(), { x: 32, y: -40, z: 32 })),
  });

  // 9. API だけの受け皿
  const texture = { textureBoundsList: [{ lowerBound: 0, texture: WaypointTexture.Square }] };
  say("waypoint", attempt(() => {
    const bar = player.locatorBar, entity = new EntityWaypoint(zombie, texture, {}, { red: 1, green: 0, blue: 0 });
    bar.addWaypoint(entity);
    bar.addWaypoint(new LocationWaypoint({ dimension: dim(), x: 0, y: 0, z: 0 }, texture));
    entity.color = { red: 0, green: 1, blue: 0 };
    return { count: bar.count, max: bar.maxCount, color: entity.color };
  }));
  say("playAnimation", attempt(() => zombie.playAnimation("animation.zombie.attack_bare_hand")));
  commands("playanimation", [`playanimation @e[tag=z] animation.zombie.attack_bare_hand`, `playanimation ${P} animation.player.attack.rotations`]);
  let form = "pending";
  void new ActionFormData().title("t").button("a").show(player).then(r => { form = r.canceled ? `canceled: ${r.cancelationReason}` : `selected ${r.selection}`; }, e => { form = `rejected: ${e}`; });
  await system.waitTicks(10);
  const open = form;
  const close = attempt(() => uiManager.closeAllForms(player));
  await system.waitTicks(20);
  say("form", { open, close, after: form });
  say("gameMode", attempt(() => { player.setGameMode(GameMode.Adventure); return player.getGameMode(); }));
}

system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
  if (id !== "probe:run") return;
  probe().then(() => console.log("LOWFREQ_DONE"), e => console.log(`LOWFREQ_FAILED ${e}\n${e?.stack}`));
});
