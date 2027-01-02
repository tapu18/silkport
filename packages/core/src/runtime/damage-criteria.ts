// What one hit adds to the criteria of minecraft.custom that count damage (#2182). Measured in Java 26.3 and BDS by
// packages/runtime-host/src/damage-criteria.servers.test.ts.

export const damageCriteria = {
  "custom:damage_absorbed": "minecraft.custom:minecraft.damage_absorbed",
  "custom:damage_dealt": "minecraft.custom:minecraft.damage_dealt",
  "custom:damage_dealt_absorbed": "minecraft.custom:minecraft.damage_dealt_absorbed",
  "custom:damage_dealt_resisted": "minecraft.custom:minecraft.damage_dealt_resisted",
  "custom:damage_resisted": "minecraft.custom:minecraft.damage_resisted",
  "custom:damage_taken": "minecraft.custom:minecraft.damage_taken",
} as const;
export type DamageCriterion = typeof damageCriteria[keyof typeof damageCriteria];
const criteria: ReadonlySet<string> = new Set(Object.values(damageCriteria));
export const isDamageCriterion = (criterion: string): criterion is DamageCriterion => criteria.has(criterion);

/** What the report says of a criterion that misses some hits. */
export const resistedLoss = (criterion: string): string | undefined =>
  /^(?:minecraft\.)?custom:(?:minecraft\.)?damage_(?:dealt_)?resisted$/.test(criterion) ? `score criterion ${criterion}: full resistance hides the damage` : undefined;

export interface DamageDone {
  /** The name of a player who was hurt. */
  victim?: string | undefined;
  /** The name of a player who caused it. */
  attacker?: string | undefined;
  /** The damage after everything but absorption. */
  damage: number;
  /** The health it took, also below zero. */
  lost: number;
  /** The part that the resistance effect took away. */
  resisted: number;
  /** The victim's health before an attack with the hand or a weapon. Commands and projectiles are no such attack. */
  meleeFrom?: number | undefined;
}

/** From here on Java takes damage for endless and counts nothing. */
const endless = 3.4028234663852886e37;
/** Java's `Math.round(amount * 10)` of floats. */
const tenths = (amount: number): number => amount > 0 && amount < endless ? Math.min(2147483647, Math.round(Math.fround(Math.fround(amount) * 10))) : 0;
/** Health is a float, so the health lost can differ from the damage by this part without any absorption. */
const inexact = 1e-5;

export function damageCounts({victim, attacker, damage, lost, resisted, meleeFrom}: DamageDone): [holder: string, criterion: DamageCriterion, amount: number][] {
  const whole = Math.abs(damage - lost) <= inexact * Math.max(20, damage), absorbed = whole ? 0 : tenths(damage - lost);
  const counts: [string, DamageCriterion, number][] = [];
  const add = (holder: string | undefined, name: keyof typeof damageCriteria, amount: number) => { if (holder !== undefined && amount) counts.push([holder, damageCriteria[name], amount]); };
  // A player who is hurt counts these, and then nobody counts having dealt them.
  const dealt = victim === undefined;
  add(victim ?? attacker, dealt ? "custom:damage_dealt_resisted" : "custom:damage_resisted", tenths(resisted));
  add(victim ?? attacker, dealt ? "custom:damage_dealt_absorbed" : "custom:damage_absorbed", absorbed);
  add(victim, "custom:damage_taken", tenths(whole ? damage : lost));
  if (meleeFrom !== undefined) add(attacker, "custom:damage_dealt", tenths(Math.min(lost, meleeFrom)));
  return counts;
}

/** The part of the damage that a level of resistance takes away, 1 for all of it. */
export const resistedPart = (amplifier: number): number => Math.min(1, 0.2 * (amplifier + 1));

/** The causes of Bedrock that each enchantment protects from, and the points of a level. 25 points would stop everything. */
const protections: Readonly<Record<string, [points: number, causes: readonly string[] | undefined]>> = {
  protection: [1, undefined],
  fire_protection: [2, ["fire", "fireTick", "lava", "magma"]],
  blast_protection: [2, ["entityExplosion", "blockExplosion"]],
  projectile_protection: [2, ["projectile"]],
  feather_falling: [3, ["fall", "stalagmite"]],
};
const unprotected: ReadonlySet<string> = new Set(["void", "starve", "selfDestruct", "sonicBoom"]);
/** The part of the damage that the enchantments of worn armor leave in Bedrock. */
export function protectionFactor(cause: string, enchantments: Iterable<readonly [id: string, level: number]>): number {
  if (unprotected.has(cause)) return 1;
  let points = 0;
  for (const [id, level] of enchantments) {
    const [each, causes] = protections[id.replace("minecraft:", "")] ?? [0, undefined];
    if (!causes || causes.includes(cause)) points += each * level;
  }
  return 1 - Math.min(20, points) / 25;
}
