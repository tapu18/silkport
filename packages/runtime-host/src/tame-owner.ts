import type { Entity, Player } from "@minecraft/server";

export type TameOwner = {tamed: boolean; player?: Player | undefined; id?: string | undefined};
/** Whether a mob that can be tamed is, and by whom. The player is there only while online. */
export function tameOwner(entity: Entity): TameOwner | undefined {
  const tamed = entity.getComponent("minecraft:is_tamed");
  if (tamed) return {tamed: true, player: tamed.tamedToPlayer, id: tamed.tamedToPlayerId};
  const tameable = entity.getComponent("minecraft:tameable");
  // `tame` reports its player here until the tick ends.
  return tameable && {tamed: tameable.isTamed, player: tameable.tamedToPlayer, id: tameable.tamedToPlayerId};
}
export const tamedBy = (entity: Entity): Player | undefined => {
  const player = tameOwner(entity)?.player;
  return player?.isValid ? player : undefined;
};
