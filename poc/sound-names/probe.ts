import { GameMode, system, world, type Entity } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";

/** The names to try, filled in when the test bundles this file. */
declare const NAMES: string[];

// #2082: can a server tell the name of a sound that exists from one that does not?
const attempt = (run: () => unknown) => { try { return run() ?? null; } catch (error) { return `error: ${error}`; } };
const out = (row: object) => console.log(`SOUND_ROW ${JSON.stringify(row)}`);

async function run() {
  const dimension = world.getDimension("overworld"), at = { x: 8.5, y: -59, z: 8.5 };
  const player = spawnSimulatedPlayer({ ...at, dimension }, "Listener", GameMode.Survival);
  await system.waitTicks(20);
  const registry = attempt(() => world.soundDefinitionRegistry.getDefinitions().map(({ soundEventId }) => soundEventId));
  out({ kind: "registry", ...(Array.isArray(registry) ? { count: registry.length } : { error: registry }) });
  const command = (source: { runCommand: Entity["runCommand"] }, line: string) => attempt(() => source.runCommand(line).successCount);
  for (const name of NAMES) {
    const sound = (play: () => { soundEventId: string; durationInfo?: unknown }) => attempt(() => { const { soundEventId, durationInfo } = play(); return { sameName: soundEventId === name, duration: durationInfo ?? null }; });
    out({
      kind: "play", name,
      dimensionCommand: command(dimension, `playsound ${name} Listener 8.5 -59 8.5`),
      entityCommand: command(player, `execute at @s run playsound ${name} @s ~ ~ ~`),
      dimensionApi: sound(() => dimension.playSound(name, at)),
      playerApi: sound(() => player.playSound(name)),
    });
  }
  console.log("SOUND_DONE");
}
system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
  if (id === "probe:sounds") run().catch(error => console.log(`SOUND_ERROR ${error} ${error.stack}`));
});
