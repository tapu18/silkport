import { EntityDamageCause, GameMode, system, world, type Entity } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";

// #971: does a component group on an overridden armor stand keep it from breaking?
const dim = () => world.getDimension("overworld");
const variants = ["plain", "sensor", "both", "removed", "reflect"] as const;
const causes = ["fire", "lava", "explosion", "wither_rose", "arrow", "void", "cause_void", "kill", "remove_kill"] as const;
const wait = (ticks: number) => system.waitTicks(ticks);
const attempt = (f: () => unknown) => { try { return f() ?? null; } catch (error) { return `error: ${error}`; } };
const hurts = new Map<string, Set<string>>();
world.beforeEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
  hurts.set(hurtEntity.id, (hurts.get(hurtEntity.id) ?? new Set()).add(damageSource.cause));
});
const stand = (variant: string, x: number, z: number) => {
  const entity = dim().spawnEntity("minecraft:armor_stand", { x: x + 0.5, y: -60, z: z + 0.5 });
  if (variant === "sensor" || variant === "both" || variant === "reflect") entity.triggerEvent(`probe:${variant}`);
  if (variant === "removed") { entity.triggerEvent("probe:both"); entity.triggerEvent("probe:both_off"); }
  return entity;
};
const seen = (entity: Entity) => entity.isValid ? entity.getComponent("minecraft:health")!.currentValue : "removed";
const out = (row: object) => console.log(`STAND_ROW ${JSON.stringify(row)}`);

async function run() {
  dim().runCommand("gamerule domobspawning false");
  dim().runCommand("fill 0 -61 0 63 -61 63 obsidian");
  const placed = causes.flatMap((cause, i) => variants.map((variant, j) => ({ cause, variant, entity: stand(variant, 3 + i * 7, 3 + j * 11), x: 3 + i * 7, z: 3 + j * 11, result: null as unknown })));
  await wait(3);
  for (const row of placed) {
    const { cause, entity, x, z } = row, at = { x: x + 0.5, y: -60, z: z + 0.5 };
    row.result = attempt(() => {
      switch (cause) {
        case "fire": return dim().runCommand(`setblock ${x} -60 ${z} fire`).successCount;
        case "lava": return dim().runCommand(`setblock ${x} -60 ${z} lava`).successCount;
        case "wither_rose": dim().runCommand(`setblock ${x} -61 ${z} soul_sand`); return dim().runCommand(`setblock ${x} -60 ${z} wither_rose`).successCount;
        case "explosion": return dim().createExplosion({ ...at, x: at.x + 1 }, 2, { breaksBlocks: false });
        case "arrow": dim().spawnEntity("minecraft:arrow", { ...at, y: -57 }).applyImpulse({ x: 0, y: -2, z: 0 }); return "shot";
        case "void": entity.teleport({ ...at, y: -110 }); return "moved";
        case "cause_void": return entity.applyDamage(100, { cause: EntityDamageCause.void });
        case "kill": return entity.runCommand("kill @s").successCount;
        case "remove_kill": return entity.kill();
      }
    });
  }
  for (const ticks of [5, 200]) {
    await wait(ticks);
    for (const { cause, variant, entity, result } of placed) out({ variant, cause, ticks, result, health: seen(entity), events: [...hurts.get(entity.id) ?? []] });
  }
  // A simulated player hits only once in a while, and a stand breaks at the second hit in a row, so two players hit it.
  const at = (x: number) => ({ x, y: -60, z: 57.5 });
  const players = [spawnSimulatedPlayer({ ...at(18.5), dimension: dim() }, "ProbeA", GameMode.Survival), spawnSimulatedPlayer({ ...at(22.5), dimension: dim() }, "ProbeB", GameMode.Survival)];
  await wait(65);
  for (const mode of [GameMode.Survival, GameMode.Adventure, GameMode.Creative]) for (const gap of [0, 2, 4]) for (const variant of variants) {
    const entity = stand(variant, 20, 58);
    for (const [i, player] of players.entries()) { player.setGameMode(mode); player.teleport(at(18.5 + i * 4), { facingLocation: { x: 20.5, y: -59, z: 58.5 } }); }
    await wait(12);
    const first = attempt(() => players[0]!.attackEntity(entity));
    if (gap) await wait(gap);
    const second = entity.isValid ? attempt(() => players[1]!.attackEntity(entity)) : null;
    await wait(4);
    out({ variant, cause: `attack_${mode}`, gap, result: [first, second], health: seen(entity), events: [] });
    if (entity.isValid) entity.remove();
    for (const item of dim().getEntities({ type: "minecraft:item" })) item.remove();
  }
  console.log("STAND_DONE");
}
system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
  if (id === "probe:stand") run().catch(error => console.log(`STAND_ERROR ${error} ${error.stack}`));
});
