// #1206: the speed and the maximum health with which Bedrock spawns the types whose values Java draws or takes from the size,
// and what is left of a hit of 12 on the types that Java gives armor of their own.
import { EntityDamageCause, system, world } from "@minecraft/server";

const round = (n: number) => Math.round(n * 1000) / 1000;
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:attribute") return;
  try {
    for (const type of ["horse", "zombie_horse", "skeleton_horse", "donkey", "llama", "panda", "slime", "magma_cube", "sulfur_cube"]) {
      const seen = new Map<string, number>();
      for (let i = 0; i < 40; i++) {
        const entity = world.getDimension("overworld").spawnEntity(`minecraft:${type}` as never, {x: 8.5, y: -60, z: 8.5});
        const read = () => {
          const movement = entity.getComponent("minecraft:movement"), health = entity.getComponent("minecraft:health"), variant = entity.getComponent("minecraft:variant")?.value;
          return {variant, speed: movement && round(movement.currentValue), usual: movement && round(movement.defaultValue), health: health?.effectiveMax};
        };
        const first = read();
        await system.waitTicks(2);
        const later = read(), key = JSON.stringify({...later, ...(JSON.stringify(first) !== JSON.stringify(later) && {first})});
        seen.set(key, (seen.get(key) ?? 0) + 1);
        entity.remove();
      }
      console.warn("ATTR_ROW " + JSON.stringify({type, seen: [...seen].sort().slice(0, 12).map(([key, count]) => ({...JSON.parse(key), count}))}));
    }
    let left = 0;
    const listener = world.beforeEvents.entityHurt.subscribe(event => { left = event.damage; });
    for (const type of ["cow", "skeleton", "drowned", "husk", "zombie", "zombie_villager_v2", "zombie_pigman", "wither", "iron_golem"]) {
      const entity = world.getDimension("overworld").spawnEntity(`minecraft:${type}` as never, {x: 8.5, y: -60, z: 8.5});
      await system.waitTicks(type === "wither" ? 240 : 2);
      left = 0;
      entity.applyDamage(12, {cause: EntityDamageCause.entityAttack});
      const worn = entity.getComponent("minecraft:equippable")?.totalArmor;
      console.warn("ATTR_ROW " + JSON.stringify({type, hit: 12, left: round(left), worn}));
      entity.remove();
    }
    world.beforeEvents.entityHurt.unsubscribe(listener);
    console.warn("ATTR_DONE");
  } catch (error) { console.warn(`ATTR_ERROR ${error}`); }
});
