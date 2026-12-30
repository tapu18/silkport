import { system, world, type VanillaEntityIdentifier } from "@minecraft/server";

// Issue #802: does an impulse move a stand without gravity, which keeps its Motion but stays in place in Java?
const delays = [0, 1, 2, 5, 10, 20, 40];

async function probe() {
  const dimension = world.getDimension("overworld");
  const spawn = (x: number, noGravity: boolean) => {
    const stand = dimension.spawnEntity("minecraft:armor_stand" as VanillaEntityIdentifier, {x, y: 100, z: 16.5});
    if (noGravity) stand.triggerEvent("je2be:no_gravity_add");
    stand.clearVelocity();
    return stand;
  };
  const stands = {no_gravity: spawn(8.5, true), gravity: spawn(16.5, false), still: spawn(24.5, true)};
  await system.waitTicks(1);
  for (const name of ["no_gravity", "gravity"] as const) stands[name].applyImpulse({x: 0.25, y: 0.5, z: -0.125});
  const start = system.currentTick;
  for (const delay of delays) {
    if (delay) await system.waitTicks(start + delay - system.currentTick);
    for (const [name, stand] of Object.entries(stands)) {
      const {x, y, z} = stand.location, motion = stand.getVelocity();
      console.log("MOTION_ROW " + JSON.stringify({name, delay, pos: [x, y, z], motion: [motion.x, motion.y, motion.z]}));
    }
  }
}

system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id === "probe:motion") probe().then(() => console.log("MOTION_DONE"), error => console.log("MOTION_ERROR " + String(error)));
});
