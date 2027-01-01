import { system, world } from "@minecraft/server";
import { deserializeStorage, readBossbarNbt, RESTORE_AREA_SIDE, RuntimeState } from "@je2be/core/host";
import { commitState, reclaimState, restoreOrInitialize, type Properties } from "./persistence.ts";
import { restoreEntities } from "./restore.ts";
import { projectAllScores } from "./holders.ts";
import { missingSavedForceload, readSavedForceload, restoreSavedForceload } from "./saved-forceload.ts";
import { addInitialTeams, takeOverTeams, type InitialTeams } from "./teams.ts";
import { forgetReleasedAreas } from "./ticking-area.ts";
import type { ObjectiveData, PlacedEntity, SavedForceloadArea, SavedSchedule } from "@je2be/core/host";

export const INIT_PROPERTY = "je2be:initialized";
export const INIT_LOG_MARK = "[je2be] initialized";

export async function initialize(objectives: ObjectiveData, entities: PlacedEntity[], storage: {id: string; chunks: string[]}[] = [], savedForceload: SavedForceloadArea[] = [], bossbars: [string, string][] = [], teams: InitialTeams = {names: [], members: []}, schedules: SavedSchedule[] = []): Promise<RuntimeState> {
  const properties: Properties = {get: key => world.getDynamicProperty(key), set: (key, value) => world.setDynamicProperty(key, value)};
  const state = restoreOrInitialize(properties, () => {
    const initial = new RuntimeState();
    for (const [id, scores, criterion, enabled, display] of objectives) {
      initial.scores.addObjective(id, criterion ?? undefined, display?.displayName);
      for (const slot of display?.slots ?? []) initial.scores.setDisplaySlot(slot, id);
      for (const [holder, name] of display?.playerNames ?? []) initial.scores.setPlayerName(holder, id, name);
      for (const holder of enabled ?? []) initial.scores.setTriggerEnabled(holder, id, true);
      for (const [holder, score] of scores) if (!initial.scores.set(holder, id, score)) throw Error(`invalid initial score ${id}/${holder}`);
    }
    for (const entry of storage) initial.storage.values.set(entry.id, deserializeStorage(entry.chunks.join("")));
    for (const [id, bar] of bossbars) initial.bossbars.restore(id, readBossbarNbt(deserializeStorage(bar)));
    // The clock starts at 0, which stands for the game time of the save.
    for (const [target, ticks] of schedules) {
      const tag = target.startsWith("#");
      initial.schedule.schedule({id: tag ? target.slice(1) : target, tag}, ticks, false);
    }
    addInitialTeams(initial.scores.teams, teams);
    return initial;
  });
  // Leftover chunks are harmless, so failing to delete them must not stop the start; the next start tries again (#393).
  try { reclaimState(properties, world.getDynamicPropertyIds()); }
  catch (error) { console.warn(`[je2be] uncommitted state chunks were not deleted: ${String(error)}`); }
  takeOverTeams(state.scores.teams, teams);
  projectAllScores(state);
  readSavedForceload(savedForceload);
  if (world.getDynamicProperty(INIT_PROPERTY)) {
    await restoreSavedForceload();
    return state;
  }
  const count = objectives.reduce((total, [, scores]) => total + scores.length, 0);
  // Before the entities, so that their chunks are not released and loaded again (#1604).
  await restoreSavedForceload(RESTORE_AREA_SIDE ** 2);
  const {failures, pending, missing, loaded, elapsedMs} = await restoreEntities(entities, {
    join: ({id}, team) => { state.scores.teams.join(id, team); },
    save: () => { if (state.scores.teams.changed) commitState(properties, state); },
  });
  if (pending === 0) {
    world.setDynamicProperty(INIT_PROPERTY, true);
    if (missingSavedForceload()) {
      // Let BDS release the temporary entity area before allocating the areas that left it no room.
      await system.waitTicks(1);
      await restoreSavedForceload();
    }
  }
  forgetReleasedAreas();
  console.warn(`${INIT_LOG_MARK} ${count} named scores, ${entities.length} entity placements, ${failures} entity errors, ` +
    `${loaded} ticking areas in ${elapsedMs} ms, ${pending} batches deferred until next world load`);
  // One unloadable area must not keep the whole world from starting (#653), so the caller goes on to load and tick.
  if (pending) console.warn(`[je2be] starting without ${missing} of ${entities.length} entities: ${pending} areas did not load; ` +
    "reopen the world to place them");
  return state;
}
