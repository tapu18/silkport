import type { Dimension, Entity } from "@minecraft/server";
import { boatStructureId, javaBoatType, javaEntityType, type BoatType, type BoatWood } from "@je2be/core/host";
import { applyTransform } from "./entity-nbt.ts";
import { placeStructure } from "./place-structure.ts";
import { versionRules } from "./version-rules.ts";

// Bedrock has one type for the boats of every wood, and no script sees the wood (#879, poc/boat-woods).

const woodProperty = "je2be:boat_wood";

const isBoat = (typeId: string): typeId is `minecraft:${BoatType}` => typeId === "minecraft:boat" || typeId === "minecraft:chest_boat";

/** The Java type of an entity. A boat that the runtime did not make counts as oak. Java 1.21.1 and earlier have one type, too. */
export function javaTypeOf(entity: Entity, typeId = entity.typeId): string {
  if (versionRules.singleBoatType || !isBoat(typeId)) return javaEntityType(typeId);
  const wood = entity.getDynamicProperty(woodProperty) as BoatWood | undefined;
  return javaBoatType({type: typeId === "minecraft:boat" ? "boat" : "chest_boat", wood: wood ?? "oak"});
}

export function spawnBoat(dimension: Dimension, position: readonly [number, number, number], type: string, wood: BoatWood): Entity {
  const entity = placeStructure(dimension, position, type, boatStructureId(type, wood));
  try {
    entity.setDynamicProperty(woodProperty, wood);
    applyTransform(entity, {position: [...position]});
    return entity;
  } catch (error) { entity.remove(); throw error; }
}
