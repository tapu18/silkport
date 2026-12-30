import { system, world, type Entity } from "@minecraft/server";

// Java forgets the scores of an entity, but not of a player, when it is removed for good: at once for a `kill` of anything without
// a death animation, 20 ticks after its death for a mob. One that is unloaded or changes its dimension keeps them (#1162,
// scenarios/datapack/score-ended-entities). Bedrock's own scoreboard also drops those of one that changes its dimension.
//
// `beforeEvents.entityRemove` tells of all of these. The chunk of an unloaded entity is not loaded any more in that event. One that
// changed its dimension already has its new location then, but the old dimension, and can be found by its ID after the event
// (poc/entity-end).

/** Ticks from a mob's death to its removal in Java. Bedrock's removal comes one tick later. */
const DEATH_TICKS = 20;
/** Scores changed in one tick are projected in the next one at the latest. */
const KEPT_TICKS = 2;

/** What keeps the scores: a `RuntimeSession`. */
export type ScoreKeeper = {
  tracksHolder(id: string): boolean;
  forgetHolder(id: string): void; 
  /** Do not read its scores from Bedrock, but write them there again. The function returned takes that back. */
  keepHolder(id: string): () => void;
};
let keeper: () => ScoreKeeper | undefined = () => undefined;

/** Removed, and not looked for yet: whether the chunk was loaded, and what gives up keeping the scores. */
const left = new Map<string, {loaded: boolean; release: () => void}>();
/** Ticks of the deaths of mobs that Bedrock has not removed yet. */
const deaths = new Map<string, number>();
const ended = new Map<string, number>();

/** Whether the entity was removed for good a moment ago. Bedrock has dropped its scores then, and it never loads again. */
export const hasEnded = (id: string): boolean => ended.size > 0 && ended.has(id);

/** Forget the scores of an entity that Java removes now, whether or not Bedrock still has it. */
export const forgetScores = (id: string): void => keeper()?.forgetHolder(id);

const exists = (id: string): boolean => {
  try { return world.getEntity(id) !== undefined; } catch { return false; }
};
/** Forget the scores of the entities that have just ended. */
export function settleEnded(): void {
  if (!left.size) return;
  const entries = [...left];
  left.clear();
  for (const [id, {loaded, release}] of entries) if (!exists(id)) {
    if (loaded) {
      ended.set(id, system.currentTick);
      forgetScores(id);
    } else release();
  }
}

/** Runs before the commands of a tick, for what ended since the last one. */
export function tickEnded(): void {
  if (!left.size && !deaths.size && !ended.size) return;
  const now = system.currentTick;
  for (const [id, tick] of ended) if (now - tick > KEPT_TICKS) ended.delete(id);
  settleEnded();
  for (const [id, tick] of deaths) if (now - tick >= DEATH_TICKS) {
    deaths.delete(id);
    forgetScores(id);
  }
}

/** A mob has died in this tick. Bedrock reports one whose health a command set to 0 only in the next tick. */
export function noteDeath({id, typeId}: Entity): void {
  // The dragon's death takes longer, so its removal counts.
  if (typeId !== "minecraft:player" && typeId !== "minecraft:ender_dragon" && !deaths.has(id)) deaths.set(id, system.currentTick);
}

export function trackEnded(current: () => ScoreKeeper | undefined): void {
  keeper = current;
  world.beforeEvents.entityRemove.subscribe(({removedEntity: entity}) => {
    const {id} = entity, scores = keeper();
    if (entity.typeId === "minecraft:player" || !scores?.tracksHolder(id)) return;
    const {dimension, location: {x, z}} = entity;
    // The height does not matter, and the void has none.
    left.set(id, {loaded: dimension.isChunkLoaded({x, y: 0, z}), release: scores.keepHolder(id)});
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { deaths.delete(removedEntityId); });
  world.afterEvents.entityDie.subscribe(({deadEntity}) => { noteDeath(deadEntity); });
}
