import { ItemStack, system, world, type Entity, type Vector3 } from "@minecraft/server";
import { floor, period, rounds, sites, wall, type Flight, type Vec } from "./shots.ts";

const vec = ({x, y, z}: Vector3): Vec => [x, y, z].map(n => Math.round(n * 1e4) / 1e4) as Vec;
const ignored = new Set(["minecraft:item", "minecraft:chicken", "minecraft:xp_orb", "minecraft:area_effect_cloud", "minecraft:player"]);
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:dispense") return;
  try {
    const dimension = world.getDimension("overworld");
    const flights = new Map<string, Flight & {entity: Entity}>();
    for (let t = 0; dimension.runCommand(`fill ${wall} ${floor} 0 ${wall} ${floor + 12} 62 stone`).successCount === 0; t++) {
      if (t === 400) throw Error("no wall");
      await system.waitTicks(1);
    }
    for (const {item, facing, at: [x, y, z]} of sites) {
      dimension.runCommand(`setblock ${x} ${y} ${z} dispenser ["facing_direction"=${{down: 0, up: 1, east: 5}[facing]}]`);
      const box = dimension.getBlock({x, y, z})!.getComponent("minecraft:inventory")!.container!;
      for (let slot = 0; slot < box.size; slot++) box.setItem(slot, new ItemStack(`minecraft:${item}`));
    }
    world.afterEvents.entitySpawn.subscribe(({entity}) => {
      if (entity.isValid && !ignored.has(entity.typeId)) flights.set(entity.id, {entity, path: [vec(entity.location)]});
    });
    world.afterEvents.projectileHitBlock.subscribe(({projectile, location}) => {
      const flight = flights.get(projectile.id);
      if (flight) flight.hit ??= vec(location);
    });
    system.runInterval(() => {
      for (const flight of flights.values()) {
        // entitySpawn of this tick comes after this loop, so a flight is first read here one tick later.
        if (flight.hit || !flight.entity.isValid) continue;
        flight.path.push(vec(flight.entity.location));
      }
    });
    const power = (block: string) => { for (const {at: [x, y, z]} of sites) dimension.runCommand(`setblock ${x - 1} ${y} ${z} ${block}`); };
    for (let n = 0; n < rounds; n++) {
      power("redstone_block");
      await system.waitTicks(10);
      power("air");
      await system.waitTicks(period - 10);
      for (const entity of dimension.getEntities()) if (entity.typeId !== "minecraft:player") entity.remove();
    }
    for (const {path, hit} of flights.values()) console.warn("SHOT " + JSON.stringify({path: path.slice(0, period), hit}));
    console.warn("SHOTS_DONE");
  } catch (error) { console.warn(`SHOTS_ERROR ${error} ${(error as Error).stack}`); }
});
