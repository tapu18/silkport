import { world, type Dimension, type Entity } from "@minecraft/server";
import { paintingBlock, summonStructureId, type Position } from "@je2be/core/host";

const blockOf = (position: Readonly<Position>) => {
  const [x, y, z] = paintingBlock([...position]);
  return {x, y, z};
};

/** Bedrock places a structure at whole blocks, so the entity moves to the exact point in the same tick. */
export function placeStructure(dimension: Dimension, position: Readonly<Position>, type: string, structure = summonStructureId(type)): Entity {
  const block = blockOf(position), near = {type: `minecraft:${type}`, location: block, maxDistance: 3};
  const before = new Set(dimension.getEntities(near).map(entity => entity.id));
  world.structureManager.place(structure, dimension, block, {includeBlocks: false});
  const placed = dimension.getEntities(near).find(entity => !before.has(entity.id));
  if (!placed) throw Error(`Bedrock did not place ${type}`);
  return placed;
}
