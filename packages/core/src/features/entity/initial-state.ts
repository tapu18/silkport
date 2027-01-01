import { babyField, startsAsBaby } from "./babies.ts";
import type { TextFormat } from "../../command/arguments.ts";
import { serializeStorage } from "../../command/ir-codec.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { entityFieldRejection, keptCustomData, updateEntityField, type EntityFieldUpdate } from "../entity_nbt/fields.ts";
import { readAttributeNbt } from "../attribute/nbt.ts";
import type { EntityAttributes } from "../attribute/value.ts";
import { isLivingType } from "./living.ts";
import { canStopType, noAiTypeRejection } from "./no-ai.ts";
import { readGolemOxidation, type GolemOxidation } from "./copper-golem.ts";
import { readVillagerData, type VillagerLook } from "./villager.ts";

import { javaEquipment, type EquipmentItem, type InitialStateIssue } from "./initial-equipment.ts";
import { savedStackSpec } from "../item/stored-spec.ts";
import { isMannequinInitialKey, mannequinInitialState, mannequinJavaType, type MannequinPose } from "./mannequin.ts";

export { equipmentReasons, javaEquipment, type EquipmentItem, type EquipmentReader, type InitialStateIssue } from "./initial-equipment.ts";

/** Shared by summon and saved-entity placement. Unsupported flags are never simulated by an inert property. */
export const initialEntityKeys = {
  Invulnerable: "living", PersistenceRequired: "spawn", DeathLootTable: "unsupported", Invisible: "armor_stand",
  NoGravity: "armor_stand", Marker: "unsupported", Health: "health", Silent: "unsupported", NoAI: "no_ai", CustomName: "name",
  active_effects: "unsupported", Small: "unsupported", ShowArms: "unsupported", NoBasePlate: "unsupported",
  CustomNameVisible: "unsupported", Pose: "unsupported", equipment: "equipment", data: "data", Age: "baby", IsBaby: "baby",
  attributes: "attributes", VillagerData: "villager",
  weather_state: "golem", next_weather_age: "golem",
} as const;
export interface EntityInitialState {
  persistent?: boolean;
  mannequin?: {pose: MannequinPose; scale: 1 | 1.2};
  invisible?: boolean;
  /** Only when Java's flag is set (#971). */
  invulnerable?: true;
  noGravity?: boolean;
  noAi?: boolean;
  health?: number;
  /** What differs from the type (#1206). Without `health`, a changed maximum also fills the health, as in Java. */
  attributes?: EntityAttributes;
  /** Java's `Age` when it is not 0: negative for a baby (#1029). */
  age?: number;
  /** Java's `IsBaby`, on the types that never grow up. */
  baby?: true;
  /** Java's custom `data`, serialized. Markers and interactions get theirs from their own NBT. */
  data?: string;
  name?: {display: string; stored?: string};
  /** Java's `VillagerData` of a villager (#1936). */
  villager?: VillagerLook;
  /** Java's `weather_state` of a copper golem, and whether it is waxed (#1188). */
  golem?: GolemOxidation;
  /** Java item IDs. The host maps them to Bedrock IDs when it applies them. */
  equipment?: EquipmentItem[];
}
/** Why `Invulnerable` of a type is not reproduced (poc/entity-data-fields, poc/armor-stand-invulnerable). */
const invulnerableRejection = (type: string): string | undefined => {
  if (type === "minecraft:armor_stand") return "Invulnerable: Bedrock breaks armor stands without a damage event to cancel";
  return isLivingType(type) ? undefined : `Invulnerable: Bedrock has no cancelable damage event for ${type}`;
};
export function prepareEntityInitialState(type: string, source: NbtCompound, textFormat: TextFormat = "snbt", saved = false) {
  const mannequin = type === mannequinJavaType ? mannequinInitialState(source) : undefined;
  const state: EntityInitialState = mannequin?.state ?? {};
  const issues: InitialStateIssue[] = mannequin?.issues ?? [];
  const reject = (field: string, reason: string) => issues.push({field, reason});
  for (const [field, value] of source.value) {
    if (mannequin && (field === "PersistenceRequired" || isMannequinInitialKey(field))) continue;
    if (!Object.hasOwn(initialEntityKeys, field)) continue;
    const mode = initialEntityKeys[field as keyof typeof initialEntityKeys];
    if (mode === "unsupported") {
      reject(field, entityFieldRejection(field, true) ?? `${field}: no generic Bedrock setter for this Java entity state`);
    } else if (mode === "no_ai" && !canStopType(type)) {
      reject(field, noAiTypeRejection(type));
    } else if (mode === "baby") {
      const read = babyField(type, field as "Age" | "IsBaby", value.value);
      if ("reason" in read) reject(field, read.reason);
      else Object.assign(state, read.state);
    } else if (mode === "villager" || mode === "golem") {
      continue; // Read below, from several keys.
    } else if (mode === "attributes") {
      const {attributes, losses} = readAttributeNbt(type, value, saved);
      if (attributes) state.attributes = attributes;
      for (const reason of losses) issues.push({field, reason, approximation: true});
    } else if (mode === "data") {
      const data = type === "minecraft:marker" || type === "minecraft:interaction" ? undefined : keptCustomData(type, source, textFormat);
      if (data) state.data = serializeStorage(data);
    } else if (mode === "name") {
      const update: EntityFieldUpdate = {};
      const result = updateEntityField(update, "CustomName", {path: [{kind: "key", key: "CustomName"}], value}, undefined, false, textFormat, type);
      if (typeof result === "string") reject(field, result);
      else if (update.name) state.name = {display: update.name.display, ...(update.name.component && {
        stored: serializeStorage(nbt.compound({name: update.name.component, display: nbt.string(update.name.display)})),
      })};
    } else if (mode === "equipment") {
      if (value.type !== "compound") { reject(field, "equipment: expected a compound"); continue; }
      const read = javaEquipment(value, undefined, undefined, stack => savedStackSpec(stack, textFormat));
      state.equipment = read.items;
      issues.push(...read.issues);
    } else if (mode === "health") {
      if (typeof value.value !== "number" || !Number.isFinite(value.value) || value.value <= 0) reject(field, "Health: expected a finite positive health; dead entities cannot be initialized");
      else {
        state.health = value.value;
        issues.push({field, reason: "Health: clamped to the native Bedrock health range; maximum health and damage thresholds may differ, and entities without a health component cannot apply it", approximation: true});
      }
    } else {
      if (!["byte", "short", "int"].includes(value.type)) { reject(field, `${field}: expected an integer boolean`); continue; }
      if (mode === "living") {
        if (!value.value) continue;
        const reason = invulnerableRejection(type);
        if (reason) reject(field, reason);
        else state.invulnerable = true;
      } else if (mode === "no_ai") state.noAi = Boolean(value.value);
      else if (mode === "spawn") state.persistent = Boolean(value.value);
      else if (type !== "minecraft:armor_stand") reject(field, `${field}: implemented for armor stands only`);
      else if (field === "NoGravity") state.noGravity = Boolean(value.value);
      else state.invisible = Boolean(value.value);
    }
  }
  const villagerData = source.value.get("VillagerData");
  if (villagerData) {
    const {look, issues: losses} = readVillagerData(type, villagerData, startsAsBaby(state));
    if (look) state.villager = look;
    issues.push(...losses);
  }
  const {golem, issues: golemLosses} = readGolemOxidation(type, source, saved);
  if (golem) state.golem = golem;
  issues.push(...golemLosses);
  // The runtime gives the entity the maximum of the NBT, so its health needs no clamping to Bedrock's.
  const exactHealth = state.attributes?.max_health && type !== "minecraft:armor_stand";
  return {state, issues: exactHealth ? issues.filter(({field, approximation}) => field !== "Health" || !approximation) : issues};
}
export const initialStateWarning = ({field, reason, approximation}: InitialStateIssue) => `summon NBT ${approximation ? "近似" : "未対応"}キー: ${field} (${reason})`;
