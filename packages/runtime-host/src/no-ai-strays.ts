// Shared by the server tests of `NoAI` (no-ai-held.servers.test.ts, no-ai-changes.servers.test.ts). It is not part of the product.

/** Loaded before the runtime, so that each tick it sees where the held mobs went before the runtime puts them back. */
export const early = `
import {system} from "@minecraft/server";
/** The entities to watch, each with the place it belongs to and the farthest it was from there. */
export const strays = [];
system.runInterval(() => {
  for (const row of strays) if (row.e.isValid) {
    const {x, y, z} = row.e.location;
    row.most = Math.max(row.most, Math.hypot(x - row.from.x, y - row.from.y, z - row.from.z));
  }
}, 1);`;
