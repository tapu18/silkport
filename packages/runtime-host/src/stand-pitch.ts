import { system, world, type Entity } from "@minecraft/server";
import { foreignPitch, turningTeleport } from "./pitch-decay.ts";
import { watchFacings } from "./no-ai.ts";
import { markerType } from "./pending-markers.ts";

// The Java pitch of armor stands (#584, #603). Bedrock lets it decay, so it is held in a dynamic property and written again
// every tick, before the next tick's command blocks read it. Whatever else turns a stand, a `tp` of a command block, a function
// or a player, is taken over from the pitch that Bedrock has: the last write counts, as in Java.

const property = "je2be:armor_stand_pitch";
const standType = "minecraft:armor_stand";
/** They keep any pitch in Bedrock, but a `tp` limits it (#1991, poc/entity-rotation). */
const keepers = [markerType, "je2be:text_display", "je2be:item_display", "je2be:block_display"];
/** The type that a `tp` names for its targets. */
const targetType = (command: string): string | undefined => /(?:^|\brun )(?:tp|teleport) @[a-z]\[(?:[^\]"]*,)?type=([\w:]+)/.exec(command)?.[1];
/** `shown` is the pitch that Bedrock had in the tick `at`. Undefined for a loaded stand, which may have decayed. */
type Stand = {readonly entity: Entity; pitch: number; shown: number | undefined; at: number};
const dimensions = ["overworld", "nether", "the_end"];
const stands = new Map<string, Stand>();
let restored = -1, launching = false;

function watch(entity: Entity, loaded: boolean): void {
  if (!entity.isValid || entity.typeId !== standType || !loaded && stands.has(entity.id)) return;
  const pitch = entity.getDynamicProperty(property);
  stands.set(entity.id, {entity, pitch: typeof pitch === "number" ? pitch : 0, shown: loaded || pitch !== undefined ? undefined : 0, at: -1});
}

/** Hold the pitch that was just given to the entity. */
export function holdStandPitch(entity: Entity, pitch: number): void {
  if (entity.typeId !== standType) return;
  keep(entity, pitch);
  stands.set(entity.id, {entity, pitch, shown: entity.getRotation().x, at: system.currentTick});
}
const keep = (entity: Entity, pitch: number): void => { entity.setDynamicProperty(property, pitch || undefined); };

/** Take over what else turned the stand. `ticked`: an entity tick has come since the runtime wrote its pitch. */
function takeOver(stand: Stand, actual: number, ticked: boolean): void {
  const pitch = stand.shown === undefined ? undefined : foreignPitch(actual, stand.shown, ticked);
  if (pitch === undefined) return;
  keep(stand.entity, pitch);
  stand.pitch = pitch;
  stand.shown = actual;
  stand.at = system.currentTick;
}

/** Once a tick, after its entity tick. */
function restore(): void {
  if (!stands.size || restored === system.currentTick) return;
  restored = system.currentTick;
  for (const [id, stand] of stands) {
    const {entity} = stand;
    if (!entity.isValid) { stands.delete(id); continue; }
    const {x, y} = entity.getRotation();
    takeOver(stand, x, stand.at !== restored);
    stand.at = restored;
    if (x === stand.pitch) { stand.shown = x; continue; }
    entity.setRotation({x: stand.pitch, y});
    stand.shown = entity.getRotation().x;
  }
}

/** The Java pitch of an armor stand whose pitch in Bedrock is `actual`. */
export function standPitch(entity: Entity, actual: number): number {
  const stand = stands.get(entity.id);
  if (!stand) return actual;
  return (stand.shown === undefined ? undefined : foreignPitch(actual, stand.shown, !launching && stand.at !== system.currentTick)) ?? stand.pitch;
}

/** Run something among the tick's command blocks, before its entity tick. */
export function amongCommandBlocks<T>(run: () => T): T {
  const outer = launching;
  launching = true;
  try { return run(); } finally { launching = outer; }
}

/** Before Bedrock runs a command: what to do after it, when it turns entities. */
export function watchTurns(command: string, executor: () => Entity | undefined): (() => void) | undefined {
  const turning = turningTeleport(command);
  if (!turning) return;
  restore();
  const settleStopped = watchFacings(turning.steep, turning.self ? executor() : undefined);
  return () => {
    settleStopped?.();
    const self = turning.self ? executor() : undefined;
    if (turning.steep) {
      const named = targetType(command), types = named === undefined ? keepers : keepers.filter(type => type === named);
      const turned = turning.self ? self ? [self] : [] : types.flatMap(type => dimensions.flatMap(id => world.getDimension(id).getEntities({type})));
      for (const entity of turned) if (entity.isValid && keepers.includes(entity.typeId)) steepen(entity);
    }
    if (turning.self) { const stand = self && stands.get(self.id); if (stand?.entity.isValid) takeOver(stand, stand.entity.getRotation().x, false); return; }
    for (const stand of stands.values()) if (stand.entity.isValid) takeOver(stand, stand.entity.getRotation().x, false);
  };
}
/** For one of the `keepers`: the pitch that `foreignPitch` finds for a stand. */
function steepen(entity: Entity): void {
  const {x, y} = entity.getRotation();
  if (Math.abs(x) === 89) entity.setRotation({x: Math.sign(x) * 90, y});
}

/** Move without turning. `Entity.teleport` limits a pitch from before, which Java leaves as it is. */
export function moveOnly(entity: Pick<Entity, "getRotation" | "setRotation">, move: () => void): void {
  const before = entity.getRotation();
  move();
  if (Math.abs(before.x) > 89) entity.setRotation(before);
}

export function trackStandPitch(): void {
  world.afterEvents.entityLoad.subscribe(({entity}) => watch(entity, true));
  world.afterEvents.entitySpawn.subscribe(({entity}) => watch(entity, false));
  world.afterEvents.worldLoad.subscribe(() => {
    for (const id of dimensions) for (const entity of world.getDimension(id).getEntities({type: standType})) if (!stands.has(entity.id)) watch(entity, true);
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { stands.delete(removedEntityId); });
  system.runInterval(restore, 1);
}
