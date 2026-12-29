import type { Dimension, Entity, Vector2, Vector3 } from "@minecraft/server";

// Markers that a tick summons and has not shown to Bedrock yet (#1877). Data packs summon a marker to calculate with its place
// and kill it a few lines later, so most of them never need an entity. A marker is spawned, with those summoned before it,
// before anything that can see it or that can spawn another entity, and at the end of the tick at the latest.
//
// `currentEntity` spawns the marker that it is asked for, so code that knows nothing of these markers gets an entity.
// `presentEntity` gives the marker as it is, for code that uses only what `PendingMarker` has.

export const markerType = "je2be:marker";

/** Bedrock's yaw and pitch after `setRotation`: 32-bit arithmetic that wraps to -180…180. */
function wrapped(angle: number): number {
  const turned = Math.fround(Math.fround(angle) + 180) % 360;
  return Math.fround((turned < 0 ? Math.fround(turned + 360) : turned) - 180);
}

/** The part of `Entity` that the runtime uses of a marker, with the answers that Bedrock gives for `je2be:marker`. */
export class PendingMarker {
  readonly typeId = markerType;
  readonly id: string;
  readonly dimension: Dimension;
  readonly properties = new Map<string, boolean | number | string | Vector3>();
  readonly tags = new Set<string>();
  /** Killed in this tick: only the lines that still run as it can tell. */
  killed = false;
  /** What it became. A list that a line still goes through can hold the marker itself. */
  entity: Entity | undefined;
  nameTag = "";
  isValid = true;
  #at: Vector3;
  #rotation: Vector2 = {x: 0, y: 0};
  constructor(id: string, dimension: Dimension, at: Vector3) { this.id = id; this.dimension = dimension; this.#at = rounded(at); }

  get location(): Vector3 { return this.entity ? this.entity.location : {...this.#at}; }
  getHeadLocation(): Vector3 { return this.location; }
  getRotation(): Vector2 { return this.entity ? this.entity.getRotation() : {...this.#rotation}; }
  setRotation({x, y}: Vector2): void { this.#rotation = {x: wrapped(x), y: wrapped(y)}; }
  /** The hit box of pack/entities/marker.json. */
  getAABB(): {center: Vector3; extent: Vector3} {
    if (this.entity) return this.entity.getAABB();
    const sides = [this.#at.x - SIZE / 2, this.#at.y, this.#at.z - SIZE / 2].map((lower, i) => {
      const from = Math.fround(lower), to = Math.fround(i === 1 ? from + SIZE : lower + SIZE);
      return [Math.fround((from + to) / 2), (to - from) / 2] as const;
    });
    const [[x, dx], [y, dy], [z, dz]] = sides as unknown as [readonly [number, number], readonly [number, number], readonly [number, number]];
    return {center: {x, y, z}, extent: {x: dx, y: dy, z: dz}};
  }
  teleport(at: Vector3, options?: {rotation?: Vector2}): void {
    this.#at = rounded(at);
    if (options?.rotation) this.setRotation(options.rotation);
    // Bedrock limits the pitch here, also one from before.
    this.#rotation.x = Math.max(-89, Math.min(89, this.#rotation.x));
  }
  tryTeleport(at: Vector3, options?: {rotation?: Vector2}): boolean { this.teleport(at, options); return true; }

  /** In the order of adding. Bedrock's order depends on the tags of the whole world, and Java has none. */
  getTags(): string[] { return this.entity ? this.entity.getTags() : [...this.tags]; }
  hasTag(tag: string): boolean { return this.tags.has(tag); }
  addTag(tag: string): boolean {
    if (tag.length > 255) throw Error("tag length");
    if (this.tags.has(tag)) return false;
    this.tags.add(tag);
    return true;
  }
  removeTag(tag: string): boolean { return this.tags.delete(tag); }
  getDynamicProperty(key: string): boolean | number | string | Vector3 | undefined { return this.properties.get(key); }
  setDynamicProperty(key: string, value?: boolean | number | string | Vector3): void {
    if (value === undefined) this.properties.delete(key); else this.properties.set(key, value);
  }
  getComponent(): undefined { return undefined; }
}
const SIZE = 0.005;
const rounded = ({x, y, z}: Vector3): Vector3 => ({x: Math.fround(x), y: Math.fround(y), z: Math.fround(z)});

/** Numeric like Bedrock's IDs, but too large to be one: sorted after them (`sortBySpawnOrder`), and no fake player (`holderTarget`). */
const FIRST_ID = 9_000_000_000_000_000_000n;
let serial = 0n;
export const isPendingId = (id: string): boolean => id.length === 19 && id.startsWith("9");

type Spawn = (marker: PendingMarker) => Entity;
const markers = new Map<string, {marker: PendingMarker; spawn: Spawn}>();
let holding = false, suspended = 0;

/** Hears of a marker that became an entity, before anyone looks for the entity. */
export type SpawnListener = (id: string, entity: Entity) => void;
const spawnListeners: SpawnListener[] = [], goneListeners: ((id: string) => void)[] = [];
export const whenSpawned = (listener: SpawnListener): void => { spawnListeners.push(listener); };
/** Called with an ID that no marker has any more, because it was spawned or killed. */
export const whenGone = (listener: (id: string) => void): void => { goneListeners.push(listener); };
let spawned: SpawnListener | undefined, dropped: ((id: string) => void) | undefined;

/** Hold the markers that are summoned from now on, until `endPending`. */
export function beginPending(onSpawn: SpawnListener, onDrop: (id: string) => void): void { endPending(); holding = true; spawned = onSpawn; dropped = onDrop; }
export function endPending(): void {
  for (const {marker} of [...markers.values()]) if (marker.killed) dropPending(marker.id);
  spawnPending();
  holding = false;
  spawned = dropped = undefined;
}
/** Run something that can look at the world, or add to it, at any point. No marker waits meanwhile. */
export function withoutPending<T>(run: () => T): T {
  spawnPending();
  suspended++;
  try { return run(); } finally { suspended--; }
}

/** Where Bedrock could spawn the marker in any case. Every dimension has these heights. */
const canHold = (dimension: Dimension, {x, y, z}: Vector3): boolean =>
  (y >= 0 && y < 128 || y >= -64 && y < 320 && y >= dimension.heightRange.min && y < dimension.heightRange.max) && Number.isFinite(x) && Number.isFinite(z) && dimension.isChunkLoaded({x, y, z});

/** A marker that waits, or undefined when it has to be spawned now. `spawn` makes the entity from it later. */
export function holdMarker(dimension: Dimension, at: Vector3, spawn: Spawn): PendingMarker | undefined {
  if (!holding || suspended || !canHold(dimension, at)) return;
  const marker = new PendingMarker(String(FIRST_ID + ++serial), dimension, at);
  markers.set(marker.id, {marker, spawn});
  return marker;
}
export const pendingMarker = (id: string): PendingMarker | undefined => markers.size ? markers.get(id)?.marker : undefined;
/** Those that a selection lists, in the order of their summons. */
export function pendingMarkers(): PendingMarker[] {
  const listed: PendingMarker[] = [];
  for (const {marker} of markers.values()) if (!marker.killed) listed.push(marker);
  return listed;
}
/** Whether a marker that waits may move there. Otherwise Bedrock has to move the entity. */
export const canMove = (marker: PendingMarker, at: Vector3): boolean => canHold(marker.dimension, at);

/** Spawn the markers that wait, so that they are older than what comes next. Those killed stay behind, except `also`. */
export function spawnPending(also?: string): void {
  if (!markers.size) return;
  for (const [id, {marker, spawn}] of [...markers]) {
    if (marker.killed && id !== also || !markers.has(id)) continue;
    markers.delete(id);
    try {
      const entity = marker.entity = spawn(marker);
      for (const listener of spawnListeners) listener(id, entity);
      spawned?.(id, entity);
    } catch (error) {
      marker.isValid = false;
      dropped?.(id);
      console.warn(`[je2be] summoned marker lost at ${Object.values(marker.location).join(" ")}: ${error instanceof Error ? error.message : String(error)}`);
    }
    for (const gone of goneListeners) gone(id);
  }
}
/** Remove a killed marker, or one whose summon failed, for good. False for anything else. */
export function dropPending(id: string): boolean {
  const known = markers.size ? markers.get(id) : undefined;
  if (!known) return false;
  markers.delete(id);
  known.marker.isValid = false;
  dropped?.(id);
  for (const gone of goneListeners) gone(id);
  return true;
}
