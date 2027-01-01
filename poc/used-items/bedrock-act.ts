// The actions of trials.ts by a simulated player, and the events that BDS sends for them (#2054).
import { BlockPermutation, Direction, GameMode, ItemStack, system, world, type Entity, type Vector3 } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import type { Trial } from "./trials.ts";

export interface BedrockTrial extends Omit<Trial, "block" | "items"> { name: string; block?: {id: string; states: Record<string, string | number | boolean>}; }

const logs = new Map<string, string[]>();
const note = (player: Entity | undefined, event: string, item: ItemStack | undefined) => {
  if (player) logs.get(player.id)?.push(`${event}:${item?.typeId.replace("minecraft:", "") ?? ""}`);
};
const {afterEvents} = world;
const held = (player: Entity) => player.getComponent("minecraft:inventory")!.container.getItem(0);
afterEvents.itemUse.subscribe(e => {
  note(e.source, "itemUse", e.itemStack);
  if (e.itemStack.typeId === "minecraft:fishing_rod") {
    const hooks = e.source.dimension.getEntities({type: "minecraft:fishing_hook"}).filter(hook => hook.getComponent("minecraft:projectile")?.owner?.id === e.source.id);
    logs.get(e.source.id)?.push("hooks=" + hooks.length);
  }
});
afterEvents.itemCompleteUse.subscribe(e => note(e.source, "itemCompleteUse", e.itemStack));
afterEvents.itemReleaseUse.subscribe(e => note(e.source, `itemReleaseUse.${e.useDuration}`, e.itemStack));
afterEvents.playerInteractWithBlock.subscribe(e => {
  note(e.player, "interactBlock", e.beforeItemStack);
  if (e.beforeItemStack?.typeId === e.itemStack?.typeId && e.beforeItemStack?.amount === e.itemStack?.amount
    && e.beforeItemStack?.getComponent("minecraft:durability")?.damage === e.itemStack?.getComponent("minecraft:durability")?.damage) note(e.player, "sameItem", e.itemStack);
});
afterEvents.playerInteractWithEntity.subscribe(e => note(e.player, "interactEntity", e.beforeItemStack));
afterEvents.playerPlaceBlock.subscribe(e => logs.get(e.player.id)?.push(`placeBlock:${e.block.typeId.replace("minecraft:", "")}`));
afterEvents.playerBreakBlock.subscribe(e => note(e.player, "breakBlock", e.itemStackBeforeBreak));
afterEvents.entityHitEntity.subscribe(e => note(e.damagingEntity, "hit", held(e.damagingEntity)));
// What a player throws up can fall on that player, or not.
afterEvents.entityHurt.subscribe(({damageSource: {damagingEntity: by, cause}}) => { if (by?.typeId === "minecraft:player" && cause !== "projectile") note(by, `hurt.${cause}`, held(by)); });
afterEvents.entityHeal.subscribe(e => { if (e.healedEntity.typeId === "minecraft:player" && e.healSource.cause !== "Regeneration") note(e.healedEntity, `heal.${e.healSource.cause}`, undefined); });

export const overworld = () => world.getDimension("overworld");
const sides = {up: [Direction.Up, {x: 0.5, y: 1, z: 0.5}], north: [Direction.North, {x: 0.5, y: 0.5, z: 0}], down: [Direction.Down, {x: 0.5, y: 0, z: 0.5}]} as const;


export const gameRules = ["dotiledrops false", "domobspawning false", "mobgriefing false", "dofiretick false", "randomtickspeed 0", "tntexplodes false", "naturalregeneration false"];

/** One player and the area it acts in. `act` returns the events of one action: `itemUse:egg` names the event and the item in it. */
export async function bedrockActor(name: string, corner: {x: number; z: number}) {
  const dimension = overworld(), stand = {x: corner.x + 0.5, y: -60, z: corner.z + 0.5};
  const player = spawnSimulatedPlayer({...stand, dimension}, name, GameMode.Survival);
  await system.waitTicks(80);
  const log: string[] = [];
  logs.set(player.id, log);
  const slots = player.getComponent("minecraft:inventory")!.container;
  const box = (y0: number, y1: number, block: string) => dimension.runCommand(`fill ${corner.x - 4} ${y0} ${corner.z - 4} ${corner.x + 4} ${y1} ${corner.z + 5} ${block}`);
  const near = () => dimension.getEntities({location: stand, maxDistance: 7}).filter(e => e.typeId !== "minecraft:player");
  /** `id` is the Bedrock item. `started` runs when everything is ready for the action. */
  const act = async (id: string, trial: BedrockTrial, started: () => void = () => {}): Promise<string> => {
    const {act, block, face = "up", creative, mob = "pig", arrow, hit, twice, early = 12, loadOnly, hungry, worn, command, look} = trial;
    const position: Vector3 = {x: corner.x, y: face === "down" ? -58 : -60, z: corner.z + 3};
    for (const e of near()) e.remove();
    box(-60, -56, "air");
    box(-61, -61, "stone");
    if (block) dimension.setBlockPermutation(position, BlockPermutation.resolve(block.id, block.states));
    if (!(player.getComponent("minecraft:health")!.currentValue > 0)) player.respawn();
    player.setGameMode(creative ? GameMode.Creative : GameMode.Survival);
    player.teleport(stand, {rotation: {x: act === "air" || act === "hold" || act === "release" ? look ?? -90 : 30, y: 0}});
    slots.clearAll();
    player.selectedSlotIndex = 0;
    const stack = new ItemStack("minecraft:" + id);
    if (worn) { const durability = stack.getComponent("minecraft:durability")!; durability.damage = durability.maxDurability - 1; }
    slots.setItem(0, stack);
    if (arrow) slots.setItem(1, new ItemStack("minecraft:arrow", 4));
    player.addEffect("fire_resistance", 20000, {showParticles: false});
    await system.waitTicks(2);
    const target = act === "attack" || act === "entity" || act === "command" ? dimension.spawnEntity("minecraft:" + mob, {x: corner.x + 0.5, y: -60, z: corner.z + 2.5}) : undefined;
    {
      const hunger = player.getComponent("minecraft:player.hunger");
      hunger?.setCurrentValue(hungry || act === "hold" || act === "release" ? 4 : 20);
    }
    if (target) await system.waitTicks(1);
    started();
    log.length = 0;
    // Bedrock refuses the next use for some ticks (#1287).
    const until = async (run: () => boolean, seen = 0) => { for (let i = 0; i < 14; i++) { if (run()) return true; if (log.length > seen) return false; await system.waitTicks(1); } return false; };
    const use = () => until(() => player.useItemInSlot(0));
    const [direction, cursor] = sides[face];
    if (act === "air" || act === "hold" || act === "release") await use();
    if (twice) { await system.waitTicks(12); await until(() => player.useItemInSlot(0), log.length); }
    if (act === "on" || act === "liquid") await until(() => player.useItemInSlotOnBlock(0, position, direction, cursor));
    if (act === "dig") {
      player.addEffect("haste", 200, {amplifier: 255, showParticles: false});
      player.breakBlock(position);
      for (let i = 0; i < 160 && !log.length; i++) await system.waitTicks(1);
      player.stopBreakingBlock();
    }
    if (act === "attack") {
      for (let i = 0; i < 20 && !log.length; i++) {
        target!.teleport({x: corner.x + 0.5, y: -60, z: corner.z + 2.5});
        player.lookAtEntity(target!);
        player.attackEntity(target!);
        await system.waitTicks(1);
      }
    }
    if (act === "command") dimension.runCommand(command!.replaceAll("MOB", `@e[type=${mob},x=${corner.x},y=-60,z=${corner.z},r=8]`).replaceAll("BOT", name).replace(" player_attack by ", " entity_attack entity "));
    if (act === "entity") player.interactWithEntity(target!);
    if (act === "hold") await system.waitTicks(hit ? 10 : 45);
    if (act === "release") {
      await system.waitTicks(id === "crossbow" ? 30 : early);
      player.stopUsingItem();
      if (id === "crossbow" && arrow && !loadOnly) { await system.waitTicks(2); await use(); }
    }
    if (hit) player.applyDamage(hit);
    await system.waitTicks(2);
    player.stopUsingItem();
    return log.join(" ");
  };
  return {player, act};
}
