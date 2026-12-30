import { world, type Entity } from "@minecraft/server";
import { isDisplayType } from "@je2be/core/host";
import { forgetScores } from "./ended-entities.ts";
import { dropPending, pendingMarker, whenSpawned } from "./pending-markers.ts";

// In Java, the lines after a `kill @s` still run as the killed entity: `@s`, its position, tags and NBT answer until the function
// ends, though `@e` no longer lists it and its scores are gone. Bedrock does the same for mobs, but takes a stand-in that it does not run as a mob out of
// the world at once (#1816). So the runtime leaves such a one out of what it lists, and removes it when its tick ends.

const held = new Set<string>();
/** Removed before their tick ended. */
const released = new Set<string>();

export const isHeldKill = (id: string): boolean => held.size > 0 && held.has(id);
export const isReleasedKill = (id: string): boolean => released.has(id);

/** Kill a stand-in at the end of the tick. False for any other entity. */
export function holdKill(entity: Entity): boolean {
  if (entity.typeId !== "je2be:marker" && entity.typeId !== "je2be:interaction" && !isDisplayType(entity.typeId)) return false;
  held.add(entity.id);
  const marker = pendingMarker(entity.id);
  if (marker) marker.killed = true;
  forgetScores(entity.id);
  return true;
}
// A line that runs as a killed marker can still need the entity.
whenSpawned((old, {id}) => { if (held.delete(old)) held.add(id); });

/** Remove what was killed. Also before anything of Bedrock's own that could find it. */
export function releaseKills(): void {
  if (!held.size) return;
  const ids = [...held];
  held.clear();
  for (const id of ids) {
    released.add(id);
    if (dropPending(id)) continue;
    try { world.getEntity(id)?.kill(); }
    catch (error) { console.warn(`[je2be] killed entity ${id}: ${error instanceof Error ? error.message : String(error)}`); }
  }
}

/** The lines that could still run as a killed entity are over. */
export function endKills(): void {
  releaseKills();
  released.clear();
}

/** Whether a Bedrock command can select entities other than its executor and players, or run a function that does. */
export const findsEntities = (command: string): boolean => /@[enr]|(?:^|\brun )(?:function|schedule|scriptevent|structure) /.test(command);
