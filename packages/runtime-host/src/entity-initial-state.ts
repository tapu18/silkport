import { ItemStack, type Entity, type EquipmentSlot, type SpawnEntityOptions } from "@minecraft/server";
import { deserializeStorage, mannequinPoseProperty, mannequinType, type EntityInitialState, type EquipmentItem } from "@je2be/core/host";
import { javaMaxHealth, startAttributes } from "./attributes.ts";
import { startGolemOxidation } from "./copper-golem.ts";
import { writeNoAi } from "./no-ai.ts";
import { writeInvulnerable } from "./entity-state.ts";
import { writeMobAge } from "./mob-age.ts";
import { applyArmorStandGravity, applyArmorStandInvisibility, setEntityName, writeCustomData } from "./entity-nbt.ts";
import { noteWorn, storedStack } from "./worn-items.ts";

export function initialSpawnOptions(state: EntityInitialState): SpawnEntityOptions {
  return state.persistent === undefined ? {} : {initialPersistence: state.persistent};
}

const COMMAND_SLOTS = {
  Head: "slot.armor.head", Chest: "slot.armor.chest", Legs: "slot.armor.legs", Feet: "slot.armor.feet",
  Mainhand: "slot.weapon.mainhand", Offhand: "slot.weapon.offhand",
};

/**
 * Equip Bedrock item IDs. Only players have the equippable component; armor stands and mobs take replaceitem (#742).
 * It also succeeds for an item that the slot refuses, so the slot is read back.
 */
export function applyEquipment(entity: Entity, items: readonly EquipmentItem[], attempt: (field: string, run: () => void) => void = (_field, run) => run()): void {
  for (const item of items) attempt("equipment." + item.slot, () => {
    if (entity.typeId === mannequinType) {
      applyMannequinMainhand(entity, item);
      return;
    }
    const equippable = entity.getComponent("minecraft:equippable");
    if (!equippable) {
      const slot = COMMAND_SLOTS[item.slot as keyof typeof COMMAND_SLOTS];
      if (!slot) throw Error(entity.typeId + " has no " + item.slot + " slot");
      const result = entity.runCommand("replaceitem entity @s " + slot + " 0 " + item.type + " " + item.count + " " + (item.damage ?? 0));
      const {type: id, count: amount, damage} = item, stored = item.stack ?? {id, amount, ...(damage && {damage})};
      if (!result.successCount || !entity.runCommand(`testfor @s[hasitem={item=${item.type},location=${slot}}]`).successCount) throw Error("equipment was rejected");
      // Fail here, not at the first read, when Bedrock cannot make the stack.
      storedStack(stored);
      noteWorn(entity, slot, stored);
      return;
    }
    const stack = item.stack ? storedStack(item.stack) : new ItemStack(item.type, item.count);
    const durability = stack.getComponent("minecraft:durability");
    if (item.damage !== undefined) {
      if (!durability) throw Error("item has no durability");
      durability.damage = item.damage;
    }
    if (!equippable.setEquipment(item.slot as EquipmentSlot, stack)) throw Error("equipment was rejected");
  });
}

/** The custom entity has command equipment slots but no Script API equippable component. */
export function applyMannequinMainhand(entity: Entity, item: EquipmentItem | null): void {
  if (item && item.slot !== "Mainhand") throw Error("mannequin supports only mainhand");
  const stack = item ? `${item.type} ${item.count}` : "air";
  if (!entity.runCommand(`replaceitem entity @s slot.weapon.mainhand 0 ${stack}`).successCount) throw Error("mannequin mainhand was rejected");
}

/** Apply each independent field and let placement report individual failures. */
export function applyEntityInitialState(entity: Entity, state: EntityInitialState, attempt: (field: string, run: () => void) => void = (_field, run) => run()): void {
  if (state.mannequin) {
    const {pose, scale} = state.mannequin;
    attempt("pose", () => entity.setProperty(mannequinPoseProperty, pose));
    if (scale === 1.2) attempt("attributes", () => entity.triggerEvent("je2be:scale_1_2"));
  }
  if (state.name) attempt("CustomName", () => setEntityName(entity, state.name!.display, state.name!.stored));
  if (state.data !== undefined) attempt("data", () => writeCustomData(entity, deserializeStorage(state.data!)));
  if (state.age !== undefined) attempt("Age", () => writeMobAge(entity, state.age!, true));
  if (state.invisible !== undefined) attempt("Invisible", () => applyArmorStandInvisibility(entity, state.invisible!));
  if (state.noGravity !== undefined) attempt("NoGravity", () => applyArmorStandGravity(entity, state.noGravity!));
  if (state.attributes) attempt("attributes", () => startAttributes(entity, state.attributes!, state.health));
  if (state.golem) attempt("weather_state", () => startGolemOxidation(entity, state.golem!));
  if (state.noAi !== undefined) attempt("NoAI", () => writeNoAi(entity, state.noAi!));
  if (state.invulnerable !== undefined) attempt("Invulnerable", () => writeInvulnerable(entity, state.invulnerable!));
  if (state.health !== undefined) attempt("Health", () => {
    const health = entity.getComponent("minecraft:health");
    if (!health || !health.setCurrentValue(Math.max(health.effectiveMin, Math.min(health.effectiveMax, javaMaxHealth(entity) ?? Infinity, state.health!)))) throw Error("Health: Bedrock health component rejected the initial value");
  });
}
