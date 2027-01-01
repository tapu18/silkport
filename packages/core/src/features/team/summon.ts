import type { NbtCompound, NbtTag } from "../../nbt/nbt.ts";
import { isLivingType } from "../entity/living.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import type { SummonResult } from "../../runtime/execution-host.ts";

/** The key of a summoned entity's NBT that names its team. Java ignores what is not an existing team. */
export const teamKey = "Team";

/**
 * Put a summoned entity, and the passenger that came with it, into the `Team` of its NBT (#2164). Java does this while it loads
 * the entity, so the next command already finds it. Up to 26.2 it does so
 * only for living entities. `type` is the Java type; a passenger is always living. Measured on Java:
 * docs/findings/05-コマンドの意味の違い/2164-summon-team.md.
 */
export function joinSummonedTeam({scores: {teams}, versionRules}: RuntimeState, type: string, result: SummonResult, initial: NbtTag | undefined, passenger?: NbtCompound): SummonResult {
  if (!result.success) return result;
  const own = versionRules.summonTeamOnlyLiving && !isLivingType(type) ? undefined : initial;
  for (const [id, source] of [[result.entity, own], [result.passenger, passenger]] as const) {
    const team = source?.type === "compound" ? source.value.get(teamKey) : undefined;
    if (id !== undefined && team?.type === "string") teams.join(id, team.value);
  }
  return result;
}
