import { world, type Entity } from "@minecraft/server";
import type { RuntimeState } from "@je2be/core/host";
import { copyCustomData, copyEntityName } from "./entity-nbt.ts";
import { bequeath, splits } from "./successors.ts";
import { versionRules } from "./version-rules.ts";

// Tags, team, name and `data` of a mob that turned into another one or split (#2286). Java gives the new mob another UUID, so it
// has no scores.

type Teams = RuntimeState["scores"]["teams"];
/** Teams of dead slimes: Java forgets the team 20 ticks after the death, one tick before Bedrock makes the parts. */
const deadTeams = new Map<string, string>();

export function trackMobChanges(teams: () => Teams | undefined): void {
  bequeath(from => copyEntityName(from));
  bequeath(from => {
    if (versionRules.changedMobsKeepLittle) return;
    const tags = from.getTags(), data = copyCustomData(from), team = teams()?.of(from.id) ?? deadTeams.get(from.id);
    if (!tags.length && !data && team === undefined) return;
    return to => {
      for (const tag of tags) to.addTag(tag);
      if (team !== undefined) teams()?.join(to.id, team);
      data?.(to);
    };
  });
  world.afterEvents.entityDie.subscribe(({deadEntity: {id, typeId}}: {deadEntity: Entity}) => {
    const team = splits(typeId) ? teams()?.of(id) : undefined;
    if (team !== undefined) deadTeams.set(id, team);
  });
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { deadTeams.delete(removedEntityId); });
}
