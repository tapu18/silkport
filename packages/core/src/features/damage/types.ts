/**
 * Java's damage types (up to 26.3; `changedJavaDamageTypes` has what later versions changed) and the Bedrock cause that hurts alike (#962). The properties come from the vanilla
 * damage type definitions and tags; poc/damage measured both sides, and docs/findings/05-コマンドの意味の違い/962-damage.md has
 * the results.
 */
export interface DamageType {
  /** Value of Bedrock's `EntityDamageCause` with the same treatment of armor, resistance and fire resistance. */
  cause: string;
  /** Set when Bedrock has no such cause: `cause` hurts alike but names another reason of death. */
  substitute?: true;
  /** Difficulty scales the damage to players even without an attacker. */
  alwaysScales?: true;
  /** Difficulty does not scale the damage, not even that of a mob. Only types of data packs. */
  neverScales?: true;
  /** The entity that hits is taken for a projectile. */
  projectile?: true;
  /** Hurts in full within the cooldown after a hit. Only types of data packs, and `generic_kill` from 26.4. */
  bypassesCooldown?: true;
  /** An attacker or a position does not push the target. */
  noKnockback?: true;
  bypassesInvulnerability?: true;
  /** What happens to an armor stand. Others leave it alone. */
  armorStand?: "remove" | "explode" | "kill" | "hit";
}

/** Bypasses armor, but neither effects nor the cooldown after a hit, and no vanilla mob treats it specially. */
const plain = "flyIntoWall";
const substitute = {cause: plain, substitute: true} as const;
const noKnockback = true, explosion = {cause: "entityExplosion", alwaysScales: true, noKnockback, armorStand: "explode"} as const;
const beyond = {cause: "void", noKnockback, bypassesInvulnerability: true, armorStand: "remove"} as const;
const projectile = {cause: "entityAttack", projectile: true} as const, deadly = {...projectile, armorStand: "kill"} as const;

const TYPES: Readonly<Record<string, DamageType>> = {
  arrow: deadly,
  bad_respawn_point: {...explosion, cause: "blockExplosion"},
  cactus: {cause: "contact", noKnockback},
  campfire: {cause: "fire", noKnockback},
  cramming: {...substitute, noKnockback},
  dragon_breath: {...substitute, noKnockback},
  drown: {cause: "drowning", noKnockback},
  dry_out: {cause: "temperature", noKnockback},
  ender_pearl: {cause: "fall", noKnockback},
  explosion, player_explosion: explosion,
  fall: {cause: "fall", noKnockback},
  falling_anvil: {cause: "anvil"},
  falling_block: {cause: "fallingBlock"},
  falling_stalactite: {cause: "stalactite"},
  // Fire resistance stops fireballs, which only the fire causes give.
  fireball: {cause: "fire", armorStand: "kill"},
  fireworks: {cause: "fireworks", armorStand: "explode"},
  fly_into_wall: {cause: "flyIntoWall", noKnockback},
  freeze: {cause: "freezing", noKnockback},
  generic: {...substitute, noKnockback},
  // Bedrock's selfDestruct also ignores the cooldown and absorption, which Java's does not.
  generic_kill: beyond,
  hot_floor: {cause: "magma", noKnockback},
  in_fire: {cause: "fire", noKnockback},
  // BDS refuses `suffocation` from scripts.
  in_wall: {...substitute, noKnockback},
  indirect_magic: {cause: "magic"},
  lava: {cause: "lava", noKnockback},
  lightning_bolt: {cause: "lightning", noKnockback},
  mace_smash: {cause: "maceSmash", armorStand: "hit"},
  magic: {cause: "magic", noKnockback},
  mob_attack: {cause: "entityAttack"},
  mob_attack_no_aggro: {cause: "entityAttack"},
  mob_projectile: projectile,
  on_fire: {cause: "fireTick", noKnockback},
  out_of_world: beyond,
  outside_border: {...substitute, noKnockback},
  player_attack: {cause: "entityAttack", armorStand: "hit"},
  sonic_boom: {cause: "sonicBoom", alwaysScales: true},
  spear: {cause: "entityAttack", noKnockback, armorStand: "hit"},
  spit: projectile,
  stalagmite: {cause: "stalagmite", noKnockback},
  starve: {cause: "starve", noKnockback},
  sting: {cause: "entityAttack"},
  sulfur_cube_hot: {cause: "magma", noKnockback},
  sweet_berry_bush: {cause: "contact", noKnockback},
  thorns: {cause: "thorns"},
  thrown: projectile,
  trident: deadly,
  unattributed_fireball: {cause: "fire"},
  wind_charge: deadly,
  wither: {cause: "wither", noKnockback},
  wither_skull: deadly,
};

const name = (id: string) => id.replace(/^minecraft:/, "");

/** Undefined for types of data packs. */
export const damageType = (id: string): DamageType | undefined => Object.hasOwn(TYPES, name(id)) ? TYPES[name(id)] : undefined;
/** Java's own types that a world of `dataVersion` treats unlike the table: 26.4 put `generic_kill` in `bypasses_cooldown` (#994). */
export const changedJavaDamageTypes = (dataVersion: number | undefined): Record<string, DamageType> =>
  dataVersion !== undefined && dataVersion >= 5136 ? {"minecraft:generic_kill": {...beyond, bypassesCooldown: true}} : {};
export const damageTypeIds: readonly string[] = Object.keys(TYPES).map(id => `minecraft:${id}`);

export type Difficulty = "peaceful" | "easy" | "normal" | "hard";
/** Causes whose damage armor does not reduce, and those that resistance does not either (poc/damage). */
const pastArmor: ReadonlySet<string> = new Set(["flyIntoWall", "fireTick", "drowning", "magic", "freezing", "wither", "stalagmite", "fall", "sonicBoom"]);
const pastResistance: ReadonlySet<string> = new Set(["void", "starve", "override", "selfDestruct"]);
export const ignoresResistance = (cause: string): boolean => pastResistance.has(cause);
export const ignoresArmor = (cause: string): boolean => pastArmor.has(cause) || ignoresResistance(cause);

const naturalTypes: Readonly<Record<string, string>> = {
  anvil: "falling_anvil", blockExplosion: "bad_respawn_point", campfire: "campfire", charging: "mob_attack", contact: "cactus", drowning: "drown",
  entityExplosion: "explosion", fall: "fall", fallingBlock: "falling_block", fire: "in_fire", fireTick: "on_fire", fireworks: "fireworks",
  flyIntoWall: "fly_into_wall", freezing: "freeze", lava: "lava", lightning: "lightning_bolt", maceSmash: "mace_smash", magma: "hot_floor", none: "generic",
  ramAttack: "mob_attack_no_aggro", selfDestruct: "generic_kill", sonicBoom: "sonic_boom", soulCampfire: "campfire", stalactite: "falling_stalactite",
  stalagmite: "stalagmite", starve: "starve", suffocation: "in_wall", temperature: "dry_out", thorns: "thorns", void: "out_of_world", wither: "wither",
};
const projectileTypes: Readonly<Record<string, string>> = {
  arrow: "arrow", spectral_arrow: "arrow", trident: "trident", snowball: "thrown", ice_ball: "thrown", egg: "thrown", ender_pearl: "thrown", fireball: "fireball",
  small_fireball: "fireball", wither_skull: "wither_skull", llama_spit: "spit", wind_charge: "wind_charge", breeze_wind_charge: "wind_charge",
};
/**
 * The Java type of damage that the game itself deals, as far as Bedrock's cause tells. A cause that stands for several
 * types gives the most common one. `projectile` is the Java type of the entity that hit.
 */
export function naturalDamageType(cause: string, attacker?: "player" | "other", projectile?: string): string | undefined {
  const type = cause === "entityAttack" ? attacker === "player" ? "player_attack" : "mob_attack"
    : cause === "projectile" ? projectile && (projectileTypes[name(projectile)] ?? "mob_projectile")
    : cause === "magic" ? attacker ? "indirect_magic" : "magic" : naturalTypes[cause];
  return type && `minecraft:${type}`;
}

/** What a difficulty makes of damage to players. Both editions use the same formula. */
export function scaleDamage(amount: number, difficulty: Difficulty): number {
  switch (difficulty) {
    case "peaceful": return 0;
    case "easy": return Math.min(amount / 2 + 1, amount);
    case "normal": return amount;
    case "hard": return amount * 1.5;
  }
}
/** The amount that `scaleDamage` turns into this one, or undefined when none does. */
export function unscaleDamage(scaled: number, difficulty: Difficulty): number | undefined {
  switch (difficulty) {
    case "peaceful": return undefined;
    case "easy": return scaled <= 2 ? scaled : (scaled - 1) * 2;
    case "normal": return scaled;
    case "hard": return scaled / 1.5;
  }
}
