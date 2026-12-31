import type { Entity, ItemStack } from "@minecraft/server";
import { child, instantHealth, potionContentsKey, potionEffects, type PotionEffect } from "@je2be/core/host";
import { damageEntity } from "./damage.ts";
import { storedItemComponents } from "./item-nbt.ts";

export const lingeringPotion = "minecraft:lingering_potion";
export const thrownPotions: ReadonlySet<string> = new Set(["minecraft:splash_potion", lingeringPotion]);
/** The custom effects that a stack holds. */
export function customEffects(stack: ItemStack): PotionEffect[] {
  return potionEffects(child(storedItemComponents(stack).value.get(potionContentsKey), "custom_effects")).effects;
}

/** Bedrock's longest effect stands for Java's infinite duration. */
const infinite = 20_000_000;

/** Give effects as Java does from a splash, a cloud or a drink. `share` weakens instant effects, and `duration` gives the ticks of the others. */
export function givePotionEffects(target: Entity, effects: readonly PotionEffect[], share: number, duration: (ticks: number) => number, causing?: Entity): void {
  const undead = target.getComponent("minecraft:type_family")?.hasTypeFamily("undead") === true;
  for (const effect of effects) {
    if (!target.isValid) return;
    const health = instantHealth(effect, undead, share);
    if (health === undefined) {
      const {type, amplifier, showParticles} = effect, ticks = type === "saturation" ? 1 : duration(effect.duration);
      if (ticks) target.addEffect(type, ticks < 0 ? infinite : Math.min(ticks, infinite), {amplifier, showParticles});
    } else if (effect.type === "instant_health" ? !undead : undead) {
      const component = target.getComponent("minecraft:health");
      if (component && component.currentValue > 0) component.setCurrentValue(Math.max(0, Math.min(component.effectiveMax, component.currentValue + health)));
    } else if (health) damageEntity(target.id, {type: "minecraft:indirect_magic", amount: -health, ...(causing?.isValid && {causing: causing.id})});
  }
}
