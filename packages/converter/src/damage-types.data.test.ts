import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { changedJavaDamageTypes, damageType, damageTypeIds, ignoresArmor, ignoresResistance, packDamageType, resolveRegistryTags, mergeTagDefinitions, type FunctionTagEntry } from "@je2be/core";
import { expect, it } from "vitest";
import { damageTypePath, damageTypeTagPath, readDamageScaling } from "./damage-types.ts";
import { vanillaDefinitions } from "./entity-type-tags.ts";
import { fixedJavaDataVersion, fixedJavaVersion } from "./java-grammars.ts";

const jar = fileURLToPath(new URL(`../../../servers/java-${fixedJavaVersion}/server.jar`, import.meta.url));

// The table of Java's own types was measured (#962). The rules for types of data packs have to give the same treatment for the same tags.
it.skipIf(!existsSync(jar))("derives the treatment of Java's own damage types from their definitions and tags (#1207)", () => {
  const types = vanillaDefinitions(jar, fixedJavaVersion, damageTypePath, readDamageScaling) as Record<string, string>;
  const definitions = new Map<string, FunctionTagEntry[]>();
  mergeTagDefinitions(definitions, vanillaDefinitions(jar, fixedJavaVersion, damageTypeTagPath));
  const {tags, skipped} = resolveRegistryTags(definitions, id => Object.hasOwn(types, id));
  expect(skipped).toEqual([]);
  expect(Object.keys(types).sort()).toEqual([...damageTypeIds].sort());
  const treatment = ({cause, ...type}: NonNullable<ReturnType<typeof damageType>>) => ({
    armor: ignoresArmor(cause), resistance: ignoresResistance(cause), fire: ["fire", "fireTick", "lava", "magma"].includes(cause),
    alwaysScales: type.alwaysScales, projectile: type.projectile, noKnockback: type.noKnockback, invulnerable: type.bypassesInvulnerability, armorStand: type.armorStand,
  });
  for (const id of damageTypeIds) {
    const own = new Set([...tags].flatMap(([tag, members]) => members.includes(id) ? [tag] : []));
    // Java leaves the spit of a llama out of its projectiles. The table of #962 lets the spit be the projectile of Bedrock all the same.
    if (id.endsWith("spit")) own.add("minecraft:is_projectile");
    expect.soft(treatment(packDamageType({scaling: types[id]!, tags: own}).type), id).toEqual(treatment(damageType(id)!));
  }
  const full = Object.entries(changedJavaDamageTypes(fixedJavaDataVersion)).flatMap(([id, type]) => type.bypassesCooldown ? [id] : []);
  expect(full).toEqual(tags.get("minecraft:bypasses_cooldown"));
});
