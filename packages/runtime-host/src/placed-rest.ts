import { world } from "@minecraft/server";

/** Bedrock drops `can_place_on` and `can_break` from the rest of these stacks when one is placed (#1865). Other blocks keep them. */
const drops = /^minecraft:(?:(?:[a-z_]+_)?candle|sea_pickle)$/;

/** Give the rest of a stack back the blocks that it can be placed on and break. */
export function trackPlacedRest(): void {
  world.afterEvents.playerInteractWithBlock.subscribe(({player, beforeItemStack: before, itemStack: after}) => {
    if (!before || !after || !drops.test(before.typeId) || after.typeId !== before.typeId) return;
    const places = before.getCanPlaceOn(), breaks = before.getCanDestroy();
    if (!places.length && !breaks.length) return;
    const container = player.getComponent("minecraft:inventory")?.container, slot = player.selectedSlotIndex, rest = container?.getItem(slot);
    // Something else may have changed the hand since.
    if (!container || rest?.typeId !== before.typeId || rest.amount !== after.amount || rest.getCanPlaceOn().length || rest.getCanDestroy().length) return;
    rest.setCanPlaceOn(places);
    rest.setCanDestroy(breaks);
    container.setItem(slot, rest);
  });
}
