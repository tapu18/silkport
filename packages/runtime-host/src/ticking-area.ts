import { system, world, type Dimension, type TickingAreaOptions } from "@minecraft/server";

const AREA_TIMEOUT_TICKS = 200;
/**
 * BDS unloads the entities of a released area 2 ticks later. A chunk loaded again around then may come back without
 * them until it is loaded once more (#1662).
 */
const RELOAD_DELAY_TICKS = 10;
const RELOAD_ATTEMPTS = 3;

/** By area name. */
const loaded = new Map<string, TickingAreaOptions>();
/** By chunk: the entities it had when its area was released. */
const released = new Map<string, {tick: number; ids: string[]}>();

const chunkKey = (dimension: Dimension, x: number, z: number) => `${dimension.id} ${x} ${z}`;

function chunkKeys({dimension, from, to}: TickingAreaOptions): string[] {
  const [x0, x1] = [from.x, to.x].map(x => Math.floor(x / 16)).sort((a, b) => a - b) as [number, number];
  const [z0, z1] = [from.z, to.z].map(z => Math.floor(z / 16)).sort((a, b) => a - b) as [number, number];
  const keys = [];
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) keys.push(chunkKey(dimension, x, z));
  return keys;
}

async function createArea(id: string, options: TickingAreaOptions): Promise<void> {
  let timer: number | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = system.runTimeout(() => reject(Error(`ticking area did not load in ${AREA_TIMEOUT_TICKS} ticks`)), AREA_TIMEOUT_TICKS);
    });
    await Promise.race([timeout, world.tickingAreaManager.createTickingArea(id, options)]);
  } finally {
    if (timer !== undefined) system.clearRun(timer);
  }
}

/** Load an area. The entities of chunks that `releaseTickingArea` released are there again when this resolves. */
export async function loadTickingArea(id: string, options: TickingAreaOptions): Promise<void> {
  const again = chunkKeys(options).filter(key => released.has(key));
  if (again.length) {
    const wait = Math.max(...again.map(key => released.get(key)!.tick)) + RELOAD_DELAY_TICKS - system.currentTick;
    if (wait > 0) await system.waitTicks(wait);
  }
  await createArea(id, options);
  // A single missing entity may have despawned, but a chunk whose entities are all missing was loaded without them.
  const missing = () => again.filter(key => released.get(key)!.ids.every(entity => !world.getEntity(entity)));
  let lost = missing();
  for (let attempt = 0; lost.length && attempt < RELOAD_ATTEMPTS; attempt++) {
    world.tickingAreaManager.removeTickingArea(id);
    await system.waitTicks(RELOAD_DELAY_TICKS);
    await createArea(id, options);
    lost = missing();
  }
  if (lost.length) console.warn(`[je2be] entities did not come back in ${lost.length} chunks until the next world load: ${lost.join(", ")}`);
  for (const key of again) released.delete(key);
  loaded.set(id, options);
}

/** Release an area, and remember its entities in case a later area loads the same chunks again. */
export function releaseTickingArea(id: string): void {
  const options = loaded.get(id);
  if (options) {
    loaded.delete(id);
    const keys = new Set(chunkKeys(options));
    // Chunks that another area holds stay loaded.
    for (const other of loaded.values()) for (const key of chunkKeys(other)) keys.delete(key);
    for (const entity of options.dimension.getEntities()) {
      const key = chunkKey(options.dimension, Math.floor(entity.location.x / 16), Math.floor(entity.location.z / 16));
      if (!keys.has(key)) continue;
      const entry = released.get(key);
      if (entry?.tick === system.currentTick) entry.ids.push(entity.id);
      else released.set(key, {tick: system.currentTick, ids: [entity.id]});
    }
  }
  world.tickingAreaManager.removeTickingArea(id);
}

/** Once the restore is over, no area is loaded again. */
export function forgetReleasedAreas(): void {
  loaded.clear();
  released.clear();
}
