import { expect, it } from "vitest";
import { changedDamageType, packDamageType } from "./pack-types.ts";

const properties = (scaling: string, ...tags: string[]) => ({scaling, tags: new Set(tags.map(tag => `minecraft:${tag}`))});

it("chooses the cause that hurts as the tags of a data pack's type say (#1207)", () => {
  const cause = (...tags: string[]) => packDamageType(properties("never", ...tags)).type.cause;
  expect(cause()).toBe("entityAttack");
  expect(cause("bypasses_armor")).toBe("flyIntoWall");
  expect(cause("is_fire")).toBe("fire");
  expect(cause("is_fire", "bypasses_armor")).toBe("fireTick");
  expect(cause("bypasses_armor", "bypasses_effects")).toBe("starve");
  expect(cause("bypasses_armor", "bypasses_resistance", "bypasses_invulnerability")).toBe("void");
  expect(packDamageType(properties("always", "is_explosion", "no_knockback")).type).toEqual({cause: "entityExplosion", substitute: true, alwaysScales: true, noKnockback: true, armorStand: "explode"});
  expect(packDamageType(properties("never", "bypasses_cooldown", "bypasses_armor"))).toEqual({type: {cause: "flyIntoWall", substitute: true, neverScales: true, bypassesCooldown: true}, losses: []});
});

it("names what no cause keeps", () => {
  expect(packDamageType(properties("never", "bypasses_resistance")).losses).toEqual([expect.stringContaining("防具も無視する")]);
  expect(packDamageType(properties("never", "bypasses_cooldown")).losses).toEqual([expect.stringContaining("無敵時間")]);
  expect(packDamageType(properties("never", "is_fire", "is_fall")).losses).toEqual([expect.stringMatching(/: minecraft:is_fall$/)]);
});

it("replaces Java's own types only when a pack changes how they hurt", () => {
  const before = properties("when_caused_by_living_non_player");
  expect(changedDamageType("minecraft:sting", before, properties("when_caused_by_living_non_player", "panic_causes"))).toBeUndefined();
  expect(changedDamageType("minecraft:cactus", before, properties("when_caused_by_living_non_player", "bypasses_cooldown"))!.type).toEqual({cause: "contact", bypassesCooldown: true});
  expect(changedDamageType("minecraft:cactus", before, properties("when_caused_by_living_non_player", "bypasses_armor"))!.type).toEqual({cause: "flyIntoWall", substitute: true});
});
