import { system, world, type Entity, type VanillaEntityIdentifier } from "@minecraft/server";
import { delays, each, pen, pitch, settle, types, yaw } from "./plan.ts";

/**
 * `ai`: untouched. `stopped`: movement 0, as the runtime does for `NoAI` (#1295). `held`: also `setRotation` every tick,
 * read just before it is set again. `ai_held`: the same without stopping. `no_behavior`: a custom entity without any behavior.
 */
const conditions = ["ai", "stopped", "held", "ai_held"] as const;
type Condition = typeof conditions[number] | "no_behavior";
const plan: {type: string; condition: Condition}[] = [
  ...types.flatMap(type => conditions.flatMap(condition => Array.from({length: each}, () => ({type, condition})))),
  ...Array.from({length: each}, () => ({type: "probe:no_behavior", condition: "no_behavior" as const})),
];

async function probe() {
  const d = world.getDimension("overworld");
  const actors = plan.map(({type, condition}, n) => {
    const {x, z} = pen(n);
    // `minecraft:villager` is Bedrock's old villager, which is replaced by another entity soon after its spawn.
    const id = type === "villager" ? "minecraft:villager_v2" : type.includes(":") ? type : `minecraft:${type}`;
    const e: Entity = d.spawnEntity(id as VanillaEntityIdentifier, {x, y: 90, z});
    return {type, condition, e};
  });
  const stop = () => {
    for (const {condition, e} of actors) {
      if (condition !== "stopped" && condition !== "held") continue;
      const movement = e.getComponent("minecraft:movement")!;
      if (movement.currentValue !== 0) { movement.setCurrentValue(0); e.clearVelocity(); }
    }
  };
  for (let i = 0; i < settle; i++) { stop(); await system.waitTicks(1); }
  for (const {e} of actors) if (e.runCommand(`tp @s ~ ~ ~ ${yaw} ${pitch}`).successCount !== 1) throw Error(`tp failed: ${e.typeId}`);
  const from = actors.map(({e}) => e.location), start = system.currentTick;
  for (let delay = 0; delay <= Math.max(...delays); delay++) {
    if (delay) await system.waitTicks(1);
    if (system.currentTick - start !== delay) throw Error(`tick ${system.currentTick - start}, not ${delay}`);
    actors.forEach(({type, condition, e}, n) => {
      const r = e.getRotation(), {x, z} = e.location;
      if (delays.includes(delay)) console.log("MOB_PITCH " + JSON.stringify({type, condition, delay, pitch: r.x, yaw: r.y, moved: Math.hypot(x - from[n]!.x, z - from[n]!.z)}));
      if (condition === "held" || condition === "ai_held") e.setRotation({x: pitch, y: yaw});
    });
    stop();
  }
  console.log("MOB_PITCH_DONE");
}
system.afterEvents.scriptEventReceive.subscribe(ev => {
  if (ev.id === "probe:mob_pitch") void probe().catch(error => console.log("MOB_PITCH_ERROR " + String(error)));
});
