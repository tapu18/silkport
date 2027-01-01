// The `lock` of containers saved in the Java world (#1031, #1089). Chunker drops it, so the runtime gets it as a table.
import {
  blockAt, blockEntities, child, containerLockKey, lockFamily, lockName, lockRejection, locksByName, nbt, normalizeLock, serializeStorage, textFormatFor,
  type BlockDefaults, type ContainerLock, type ContainerLockTable, type MappingLookup, type NbtCompound, type NbtTag, type RewriteContext,
} from "@je2be/core";

/** A lock that the output world does not have, so the container opens for everyone. */
export interface ContainerLockIssue {
  dimension: string;
  pos: [number, number, number];
  container: string;
  reason: string;
}

/** Java ChestBlock.getConnectedDirection: the left half's partner is clockwise of the facing. */
const clockwise: Record<string, [x: number, z: number]> = {north: [1, 0], east: [0, 1], south: [-1, 0], west: [0, -1]};
/** The offset of the other half of a large chest. Undefined for any other block. */
export function chestPartner({type, facing}: Readonly<Record<string, string>>): [number, number, number] | undefined {
  const direction = clockwise[facing ?? ""], sign = type === "left" ? 1 : type === "right" ? -1 : 0;
  return direction && sign ? [sign * direction[0] + 0, 0, sign * direction[1] + 0] : undefined;
}
const num = (tag: NbtTag | undefined): number => tag && typeof tag.value === "number" ? tag.value : NaN;

/** Block entities that read `lock`, and `Lock` before Java 1.21.2 (poc/container-lock/results.java.json). */
const lockable = /^minecraft:(?:chest|trapped_chest|copper_chest|barrel|hopper|dispenser|dropper|furnace|blast_furnace|smoker|brewing_stand|shulker_box|crafter|beacon)$/;

/** The versions of a block entity: its data, and the world whose Java loads it. */
export interface LockVersions { data: number | undefined; world: number | undefined }

/**
 * The lock as the Java version of the world loads it. Before 1.21.2 it is a name. A newer Java turns the name in a chunk or
 * template of an older one into a condition on the custom name (poc/container-lock/legacy.servers.test.ts).
 */
function loadedLock(be: NbtCompound, {data, world}: LockVersions): {name: string} | {lock: NbtCompound; json: boolean} | undefined {
  const json = textFormatFor(data) === "json", name = data === undefined || locksByName(data) ? lockName(child(be, "Lock")) : undefined;
  if (locksByName(world ?? data)) return name === undefined ? undefined : {name};
  if (name === undefined) {
    const lock = normalizeLock(child(be, "lock"), json);
    return lock && {lock, json};
  }
  // Java writes the name as JSON in every version, and since 1.21.5 the quotes belong to the text that the item needs.
  return {lock: nbt.compound({components: nbt.compound({"minecraft:custom_name": nbt.string(JSON.stringify(name))})}), json: textFormatFor(world) === "json"};
}

/**
 * The lock in the data of one block entity, or why the runtime cannot compare it. `partner` is the offset of the other half of
 * a large chest. `state` is read only for a lock that is kept.
 */
export function savedLock(be: NbtCompound, versions: LockVersions, mappings: MappingLookup | undefined, state: () => {name: string; properties: Record<string, string>} | undefined): ContainerLock | {reason: string} | undefined {
  const id = child(be, "id");
  if (id?.type !== "string" || !lockable.test(id.value)) return;
  const loaded = loadedLock(be, versions);
  if (!loaded) return;
  if (!mappings) return {reason: "ワールドの版の文法がない"};
  const rejected = "lock" in loaded && lockRejection(loaded.lock, loaded.json, mappings);
  if (rejected) return {reason: rejected};
  const block = state(), mapped = block && mappings.block(block.name, block.properties);
  if (mapped?.status !== "mapped") return {reason: "BE のブロックを特定できない"};
  const partner = chestPartner(block!.properties ?? {});
  return {
    id: lockFamily(mapped.target.id), ...("name" in loaded ? loaded : {lock: serializeStorage(loaded.lock), ...(loaded.json && {json: true as const})}),
    ...(partner && {partner}),
  };
}

export function containerLocksInChunk(chunk: NbtCompound, dimension: string, ctx: RewriteContext | undefined, worldDataVersion: number | undefined, defaults?: BlockDefaults): {table: ContainerLockTable; issues: ContainerLockIssue[]} {
  const table: ContainerLockTable = [], issues: ContainerLockIssue[] = [];
  const version = num(child(chunk, "DataVersion"));
  const versions = {data: Number.isFinite(version) ? version : worldDataVersion, world: worldDataVersion};
  for (const be of blockEntities(chunk)) {
    const pos: [number, number, number] = [num(child(be, "x")), num(child(be, "y")), num(child(be, "z"))];
    const lock = savedLock(be, versions, ctx?.mappings, () => blockAt(chunk, ...pos, defaults));
    if (!lock) continue;
    if ("reason" in lock) { issues.push({dimension, pos, container: String(child(be, "id")!.value), reason: lock.reason}); continue; }
    const {partner, ...entry} = lock;
    table.push([containerLockKey(dimension, pos), {...entry, ...(partner && {partner: pos.map((n, i) => n + partner[i]!) as [number, number, number]})}]);
  }
  return {table, issues};
}
