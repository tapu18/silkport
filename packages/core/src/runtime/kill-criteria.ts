// The entity types of the criteria minecraft.killed:<type> and minecraft.killed_by:<type> (#2053).
import { bedrockEntityType } from "../command/bedrock-command-ids.ts";
import { hasAttributes } from "../features/attribute/value.ts";
import { isLivingType } from "../features/entity/living.ts";

export type KillStatistic = "killed" | "killed_by";
export type TypedKillCriterion = `minecraft.${KillStatistic}:minecraft.${string}`;

/** Living Java types that no Bedrock entity stands for, or whose stand-in neither hurts nor is hurt. */
const absent = new Set(["giant", "illusioner", "mannequin"]);

/**
 * Whether the runtime counts this statistic for a Java type, given without a namespace, as Java does. Java never counts
 * types that are not living, so their criteria work with no event.
 */
export function countedKillType(type: string): boolean {
  const id = `minecraft:${type}`;
  if (!isLivingType(id)) return true;
  return hasAttributes(id) && !absent.has(type) && bedrockEntityType(id) !== undefined;
}

export interface Kill {
  /** The Java type of what died. */
  victim: string;
  /** The victim's name, for a player. */
  victimPlayer?: string | undefined;
  /** Whether a player dealt the final damage, and that player's name. */
  killer?: string | undefined;
  /** Who gets the credit: the Java type, and the name of a player. */
  credit?: {type: string; player?: string | undefined} | undefined;
}

/** What one death adds in Java 26.3: each holder with the criteria that go up by one. */
export function killCounts({victim, victimPlayer, killer, credit}: Kill): [holder: string, criteria: string[]][] {
  // Java breaks an armor stand without a death.
  if (!isLivingType(victim) || victim === "minecraft:armor_stand") return [];
  const statistic = (name: KillStatistic, type: string): TypedKillCriterion => `minecraft.${name}:${type.replace(":", ".")}` as TypedKillCriterion;
  const counts: [string, string[]][] = [];
  if (credit?.player !== undefined && credit.player !== victimPlayer) {
    counts.push([credit.player, ["totalKillCount", ...victimPlayer === undefined ? ["minecraft.custom:minecraft.mob_kills"] : ["playerKillCount", "minecraft.custom:minecraft.player_kills"]]]);
  }
  // Unlike the other criteria this one ignores earlier hits, and Java never counts it for a player who dies.
  if (killer !== undefined && victimPlayer === undefined) counts.push([killer, [statistic("killed", victim)]]);
  if (victimPlayer !== undefined && credit) counts.push([victimPlayer, [statistic("killed_by", credit.type)]]);
  return counts;
}
