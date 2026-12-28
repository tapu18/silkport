import type { JavaServer } from "../java.ts";

const forced = "1024 0";
/**
 * Next to a forced chunk and far from the spawn chunks: entities there can be selected but do not tick. Each command is its own RCON request
 * and ticks may pass between two of them, so a lit fuse or a running effect would answer differently from run to run (#1794).
 */
export const still = "1048 40 8";

/** Load the chunk of `still`. Its blocks may be there before its entities, and `if loaded` never passes for a chunk that does not tick. */
export async function enterStill(java: JavaServer): Promise<void> {
  await java.exec(`forceload add ${forced}`);
  await java.exec(`summon minecraft:marker ${still} {Tags:["still"]}`);
  const deadline = Date.now() + 60_000;
  while (!(await java.exec("execute if entity @e[tag=still]")).startsWith("Test passed")) {
    if (Date.now() > deadline) throw new Error(`entities at ${still} did not load`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await java.exec("kill @e[tag=still]");
}

/** The saved world lists the forced chunks, so this one has to go before that is read. */
export const leaveStill = (java: JavaServer) => java.exec(`forceload remove ${forced}`);
