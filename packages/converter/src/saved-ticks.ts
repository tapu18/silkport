// The scheduled ticks that release pressed redstone parts (#1765). Java saves them in `block_ticks`, and Chunker drops them, so a
// plate that something stood on when the world was saved would stay pressed for good. A part without a tick stays pressed in Java too.
// Measured in packages/bridge/src/saved-ticks.servers.test.ts.
import { blockAt, child, isDisplayType, type BlockDefaults, type MappingLookup, type NbtCompound, type PlacedEntity } from "@je2be/core";
import type { PendingTick } from "./bedrock-db.ts";
import { BEDROCK_DIMENSIONS } from "./java-world.ts";

/** Bedrock releases a tripwire hook by itself when it loads, and a target has no state there. */
const parts = /_pressure_plate$|_button$|lightning_rod$|sculk_sensor$|^minecraft:(?:tripwire|observer|detector_rail|lectern)$/;

export function savedTicksInChunk(chunk: NbtCompound, dimension: string, mappings: MappingLookup, defaults?: BlockDefaults): PendingTick[] {
  const saved = child(chunk, "block_ticks");
  if (saved?.type !== "list") return [];
  return saved.value.flatMap(tick => {
    const id = child(tick, "i")?.value, [x, y, z, delay] = ["x", "y", "z", "t"].map(key => Number(child(tick, key)?.value)) as [number, number, number, number];
    if (typeof id !== "string" || !parts.test(id)) return [];
    const block = blockAt(chunk, x, y, z, defaults);
    // Java ignores the tick of a block that has been replaced.
    if (block?.name !== id) return [];
    const mapped = mappings.block(id, block.properties);
    return mapped.status === "mapped" ? [{dimension, pos: [x, y, z], block: mapped.target, delay: Math.max(delay, 0)}] : [];
  });
}

const steppedOn = /pressure_plate$|^minecraft:(?:trip_wire|detector_rail)$/;
/** A multiple of the 10 or 20 ticks between two looks of these parts, so that the later looks come when Java's do. */
const HOLD = 40;

/** The runtime places the saved entities some ticks after the chunk loads. Let the parts under them look only after that. */
export function holdUnderEntities(ticks: readonly PendingTick[], entities: readonly PlacedEntity[]): PendingTick[] {
  const pressing = entities.filter(({type}) => !isDisplayType(type) && !/:(?:marker|interaction)$/.test(type));
  return ticks.map(tick => {
    const [x, y, z] = tick.pos;
    const held = steppedOn.test(tick.block.id) && pressing.some(({dimension, pos}) => dimension === BEDROCK_DIMENSIONS.get(tick.dimension)
      && Math.floor(pos.y) === y && Math.abs(pos.x - x - 0.5) < 1 && Math.abs(pos.z - z - 0.5) < 1);
    return held ? {...tick, delay: tick.delay + HOLD} : tick;
  });
}
