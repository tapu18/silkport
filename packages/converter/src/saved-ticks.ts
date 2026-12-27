// The scheduled ticks that release pressed redstone parts (#1765). Java saves them in `block_ticks`, and Chunker drops them, so a
// plate that something stood on when the world was saved would stay pressed for good. A part without a tick stays pressed in Java too.
import { blockAt, child, type BlockDefaults, type MappingLookup, type NbtCompound } from "@je2be/core";
import type { PendingTick } from "./bedrock-db.ts";

const released = /_pressure_plate$|_button$|^minecraft:tripwire$/;

export function savedTicksInChunk(chunk: NbtCompound, dimension: string, mappings: MappingLookup, defaults?: BlockDefaults): PendingTick[] {
  const saved = child(chunk, "block_ticks");
  if (saved?.type !== "list") return [];
  return saved.value.flatMap(tick => {
    const id = child(tick, "i")?.value, [x, y, z, delay] = ["x", "y", "z", "t"].map(key => Number(child(tick, key)?.value)) as [number, number, number, number];
    if (typeof id !== "string" || !released.test(id)) return [];
    const block = blockAt(chunk, x, y, z, defaults);
    // Java ignores the tick of a block that has been replaced.
    if (block?.name !== id) return [];
    const mapped = mappings.block(id, block.properties);
    return mapped.status === "mapped" ? [{dimension, pos: [x, y, z], block: mapped.target, delay: Math.max(delay, 0)}] : [];
  });
}
