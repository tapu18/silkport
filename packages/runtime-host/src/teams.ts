import { world, type Entity } from "@minecraft/server";
import type { InitPackData, RuntimeState } from "@je2be/core/host";

// The runtime's state keeps every team and member (#1976). Worlds from before it have the team of an entity in a dynamic property
// of the entity, and those of players and other names only in the init pack (#758). Both are taken over from there once.

type Teams = RuntimeState["scores"]["teams"];
const teamProperty = "je2be:team";
/** Set in a world whose entities may still have `teamProperty`. */
const ENTITY_TEAMS = "je2be:entity_teams";

/** The teams of the init pack with the members that are not placed entities. Those join when they are placed. */
export type InitialTeams = {names: readonly string[]; members: readonly (readonly [holder: string, team: string])[]};
export function initialTeams({teams = [], teamMembers = [], entities}: {teams?: InitPackData["teams"] | undefined; teamMembers?: InitPackData["teamMembers"] | undefined; entities: InitPackData["entities"]}): InitialTeams {
  return {names: [...new Set([...teams, ...teamMembers.map(([, team]) => team), ...entities.flatMap(({team}) => team === undefined ? [] : [team])])], members: teamMembers};
}
export function addInitialTeams(teams: Teams, {names, members}: InitialTeams): void {
  for (const name of names) teams.add(name);
  for (const [holder, team] of members) teams.join(holder, team);
}

function takeOver(teams: Teams, entity: Entity): void {
  if (!entity.isValid) return;
  const team = entity.getDynamicProperty(teamProperty);
  if (typeof team !== "string") return;
  // The team may have been removed since.
  if (teams.of(entity.id) === undefined) teams.join(entity.id, team);
  entity.setDynamicProperty(teamProperty, undefined);
}

/** Runs once the saved state is there. A state from before #1976 has no teams. */
export function takeOverTeams(teams: Teams, initial: InitialTeams): void {
  if (!teams.known && initial.names.length) {
    addInitialTeams(teams, initial);
    world.setDynamicProperty(ENTITY_TEAMS, true);
  }
  if (world.getDynamicProperty(ENTITY_TEAMS) !== true) return;
  world.afterEvents.entityLoad.subscribe(({entity}) => { takeOver(teams, entity); });
  for (const id of ["overworld", "nether", "the_end"]) for (const entity of world.getDimension(id).getEntities()) takeOver(teams, entity);
}
