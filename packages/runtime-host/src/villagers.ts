import type { Dimension, Entity } from "@minecraft/server";
import { villagerStructureId, type Position, type VillagerLook } from "@je2be/core/host";
import { applyTransform } from "./entity-nbt.ts";
import { placeStructure } from "./place-structure.ts";

/** A villager with the profession and the clothes that Java gave it. Events could set neither nitwits nor clothes (#1936). */
export function spawnVillager(dimension: Dimension, position: Readonly<Position>, look: VillagerLook): Entity {
  const entity = placeStructure(dimension, position, "villager_v2", villagerStructureId(look));
  try {
    applyTransform(entity, {position: [...position]});
    return entity;
  } catch (error) { entity.remove(); throw error; }
}
