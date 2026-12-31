import { damageType, type DamageType } from "./types.ts";

/** What a data pack says of a damage type: `scaling` of its definition, and the damage type tags it is in (#1207). */
export interface DamageProperties { scaling: string; tags: ReadonlySet<string> }
export const damageScalings: readonly string[] = ["never", "always", "when_caused_by_living_non_player"];

/** Tags that the runtime applies whatever the cause is. */
const applied = ["bypasses_armor", "bypasses_resistance", "bypasses_effects", "bypasses_invulnerability", "bypasses_cooldown", "no_knockback",
  "is_projectile", "always_kills_armor_stands", "can_break_armor_stand"];
/** Tags that a cause stands for. */
const byCause: Readonly<Record<string, readonly string[]>> = {
  fire: ["is_fire"], fireTick: ["is_fire"], fall: ["is_fall"], drowning: ["is_drowning"], freezing: ["is_freezing"], magic: ["witch_resistant_to"],
  anvil: ["damages_helmet"], entityExplosion: ["is_explosion"], lightning: ["is_lightning"],
};

function causeOf(has: (tag: string) => boolean): string {
  // The runtime lets `void` through to invulnerable entities, and `starve` not.
  if (has("bypasses_resistance") || has("bypasses_effects")) return has("bypasses_invulnerability") ? "void" : "starve";
  const causes = has("bypasses_armor") ? ["fireTick", "fall", "drowning", "freezing", "magic"] : ["fire", "anvil", "entityExplosion", "lightning"];
  return causes.find(cause => byCause[cause]!.some(has)) ?? (has("bypasses_armor") ? "flyIntoWall" : "entityAttack");
}

/** The Bedrock cause and corrections for a type of a data pack, as for Java's own types, and what they leave out. */
export function packDamageType({scaling, tags}: DamageProperties): {type: DamageType; losses: string[]} {
  const has = (tag: string) => tags.has(`minecraft:${tag}`), cause = causeOf(has);
  const armorStand = has("bypasses_invulnerability") ? "remove" : has("is_explosion") ? "explode" : has("always_kills_armor_stands") ? "kill" : has("can_break_armor_stand") ? "hit" : undefined;
  const type: DamageType = {
    cause, substitute: true,
    ...(scaling === "always" && {alwaysScales: true}), ...(scaling === "never" && {neverScales: true}),
    // Bedrock's own projectile damage is reduced by armor.
    ...(has("is_projectile") && cause === "entityAttack" && {projectile: true}),
    ...(has("bypasses_cooldown") && {bypassesCooldown: true}), ...(has("no_knockback") && {noKnockback: true}),
    ...(has("bypasses_invulnerability") && {bypassesInvulnerability: true}), ...(armorStand && {armorStand}),
  };
  const kept = new Set([...applied, ...byCause[cause] ?? []].map(tag => `minecraft:${tag}`));
  const left = [...tags].filter(tag => tag.startsWith("minecraft:") && !kept.has(tag)).sort();
  const losses = [
    ...(cause === "starve" || cause === "void") && !has("bypasses_armor") ? ["耐性だけを無視して防具で減る原因が BE にないため、防具も無視する"] : [],
    ...has("bypasses_cooldown") && !has("bypasses_armor") ? ["無敵時間の間の追撃は、モブが着た防具では減らない"] : [],
    ...left.length ? [`BE の原因で同じ扱いにならない、または確かめていないタグ: ${left.join(", ")}`] : [],
  ];
  return {type, losses};
}

/** The same for one of Java's own types that a pack changed. Undefined when the runtime treats it as before. */
export function changedDamageType(id: string, before: DamageProperties, after: DamageProperties): {type: DamageType; losses: string[]} | undefined {
  const known = damageType(id), old = packDamageType(before), now = packDamageType(after);
  if (JSON.stringify(old.type) === JSON.stringify(now.type)) return;
  // The table knows Java's own types better than their tags tell.
  const {substitute, ...type} = now.type;
  const keeps = known && old.type.cause === now.type.cause;
  return {type: {...type, cause: keeps ? known.cause : type.cause, ...((keeps ? known.substitute : substitute) && {substitute: true})}, losses: now.losses.filter(loss => !old.losses.includes(loss))};
}
