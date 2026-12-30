// コマンドブロック・スクリプト・エンティティの tick の順で、防具立てのピッチがいつ何度に見えるか（#603）。
import { system, world, type Entity } from "@minecraft/server";

const held = -60;
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "probe:order") return;
  const dimension = world.getDimension("overworld");
  const stand = (tag: string, x: number, z: number): Entity => {
    const entity = dimension.spawnEntity("minecraft:armor_stand", {x, y: 90, z}, {initialRotation: 0});
    entity.addTag(tag);
    return entity;
  };
  // `reader` is put 4 blocks ahead of `held` by a command block, so its place tells the pitch that block saw.
  const source = stand("held", 4.5, 4.5), reader = stand("reader", 4.5, 8.5);
  const small = stand("small", 12.5, 4.5), large = stand("large", 16.5, 4.5);
  source.setRotation({x: held, y: 0});
  let tick = 0;
  const run = system.runInterval(() => {
    tick++;
    const {location: a} = source, {location: b} = reader;
    if (tick > 5) console.log("ORDER_ROW " + JSON.stringify({tick, held: source.getRotation().x, block: Math.round(-Math.atan2(b.y - a.y, b.z - a.z) * 180 / Math.PI * 100) / 100,
      small: small.getRotation().x, large: large.getRotation().x}));
    source.setRotation({x: held, y: 0});
    // Command blocks turn them once, after this callback of tick 10.
    for (const entity of [small, large]) if (tick === 10) entity.addTag(`turn_${entity === small ? "small" : "large"}`); else if (tick === 11) for (const tag of ["turn_small", "turn_large"]) entity.removeTag(tag);
    if (tick === 20) {
      system.clearRun(run);
      // The steepest pitch that each way of turning leaves, and what a move without an angle does to it.
      const read = (turn: () => unknown) => { turn(); return large.getRotation().x; }, at = large.location;
      console.log("ORDER_STEEP " + JSON.stringify({
        setRotation: read(() => large.setRotation({x: 90, y: 0})), plainTp: read(() => large.runCommand("tp @s ~ ~ ~")),
        again: read(() => large.setRotation({x: 90, y: 0})), plainTeleport: read(() => large.teleport(at)),
        teleport: read(() => large.teleport(at, {rotation: {x: 90, y: 0}})), tp: read(() => large.runCommand("tp @s ~ ~ ~ 0 90")), up: read(() => large.runCommand("tp @s ~ ~ ~ 0 -90")),
        facing: read(() => large.runCommand("tp @s ~ ~ ~ facing ~ ~-5 ~")), exact: read(() => large.runCommand("tp @s ~ ~ ~ 0 33.3")),
      })); console.log("ORDER_DONE"); }
  }, 1);
});
