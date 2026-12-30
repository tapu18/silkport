import type { BedrockBlockCheck } from "@je2be/core/host";
import { sharesId } from "@je2be/core/host";
import { world, type Block, type Entity } from "@minecraft/server";
import { isRaised } from "./above-plates.ts";
import { dimensionOf } from "./dimension.ts";
import { isDying } from "./entity-state.ts";
import { bedrockDimension } from "./native.ts";
import { isMovingType, isPistonPart, movingPart } from "./moving-pistons.ts";
import { isDisplayRider } from "./passengers.ts";
import { currentId } from "./replaced-entities.ts";

// What `LineSkips` compares at the start of every tick, asked from Bedrock without the way through the host (#1878).

/** Whether a block is what a condition names. Undefined for one that is not loaded. */
export function blockIs(block: Block | undefined, {id, states, except}: BedrockBlockCheck): boolean | undefined {
  // Bedrock takes granite for stone (#1500).
  if (block && sharesId(id) && block.typeId !== id) return false;
  if (!block) return;
  const found = block.matches(id, states) && !(except && block.matches(id, except));
  // Java shows the head of a piston that goes out, and the base of one that comes back, as a `moving_piston` (#1473).
  if (found) return !isPistonPart(id) || !movingPart(block);
  return isMovingType(id) && !!movingPart(block);
}

export interface DirectReads {
  /** What `matchBlock` answers, for conditions that are looked at one after the other while no block changes. */
  blocks(): (place: string, dimension: string, x: number, y: number, z: number, predicate: BedrockBlockCheck) => boolean | undefined;
  position(id: string): PositionWatch;
}

export const directReads: DirectReads = {
  blocks: () => {
    // Several conditions look at the same block.
    const found = new Map<string, Block | undefined>();
    return (place, dimension, x, y, z, predicate) => {
      try {
        let block = found.get(place);
        if (!block) found.set(place, block = dimensionOf(bedrockDimension(dimension)).getBlock({x, y, z}));
        return blockIs(block, predicate);
      } catch { return undefined; }
    };
  },
  position: id => new PositionWatch(id),
};

/** Whether Java's position of the entity is not simply Bedrock's: a stand-in above a plate, the rider of a display, or an entity whose ID stands for another one or for none. */
const placedElsewhere = (id: string): boolean => isRaised(id) || isDisplayRider(id) || isDying(id) || currentId(id) !== id;

/**
 * Tells that an entity is where it was. It cannot tell of another dimension or an entity that is gone from the listing:
 * a line that reads a position depends on the listing as well, which is compared before.
 */
export class PositionWatch {
  readonly #id: string;
  #entity: Entity | undefined;
  #x = 0;
  #y = 0;
  #z = 0;
  /** The answer that belongs to the place. */
  #seen: unknown;
  constructor(id: string) { this.#id = id; }
  /** Whether the host would still answer `seen`. False when only the host can tell. */
  same(seen: unknown): boolean {
    const entity = this.#entity;
    if (!entity || seen !== this.#seen || placedElsewhere(this.#id)) return false;
    try {
      if (!entity.isValid) return false;
      const {x, y, z} = entity.location;
      return x === this.#x && y === this.#y && z === this.#z;
    } catch { return false; }
  }
  /** The host has just answered `seen`, for an entity at `position`. */
  watch(seen: unknown, position: readonly [number, number, number]): void {
    this.#entity = undefined;
    if (placedElsewhere(this.#id)) return;
    try {
      // A marker that waits for its spawn has none.
      const entity = world.getEntity(this.#id);
      if (!entity?.isValid) return;
      const {x, y, z} = entity.location;
      if (x !== position[0] || y !== position[1] || z !== position[2]) return;
      this.#entity = entity;
      [this.#x, this.#y, this.#z, this.#seen] = [x, y, z, seen];
    } catch { /* The host answers. */ }
  }
}
