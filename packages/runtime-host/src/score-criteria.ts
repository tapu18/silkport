import { system, world, EntityDamageCause, EntityHealCause, EquipmentSlot, GameMode, type ItemStack, type Player } from "@minecraft/server";
import { countsInAir, countsOnBlock, countsWhenEaten, countsWhenHitting, countsWhenMining, countsWhenReleased, countsWithTool, eventCriterion, minedJavaBlock, type EventCriterion, type MinedBlockTable, type UsedItemTable } from "@je2be/core/host";
import { killScores, onDeath, sameStack, settleDeath } from "./advancement-events.ts";
import { countedDeath, countedKill, DEATH_CRITERIA } from "./command-events.ts";
import { countsDamage, trackDamageStatistics } from "./damage-statistics.ts";
import type { RuntimeSession } from "./host.ts";
import type { StartupQueue } from "./startup-queue.ts";
import { versionRules } from "./version-rules.ts";

export function registerScoreCriteria(session: () => RuntimeSession | undefined, startup: StartupQueue, minedBlocks: MinedBlockTable = [], usedItems: UsedItemTable = []): void {
  const mined = new Map(minedBlocks), renamed = new Map(usedItems);
  /** The Java item of a stack, without a namespace. */
  const javaItem = (stack: ItemStack | undefined) => {
    const id = stack?.typeId.replace(/^minecraft:/, "");
    return id === undefined ? undefined : renamed.get(id) ?? id;
  };
  // Bedrock reports these events before the tick's command blocks, but in Java the next tick tag reads them first (#1425, #1485).
  const queue = (holder: string, criteria: readonly EventCriterion[], ...amount: [amount?: number]) => {
    const runtime = session();
    if (runtime) runtime.queueScoreEvent(holder, criteria, ...amount);
    else startup.defer(() => session()?.queueScoreEvent(holder, criteria, ...amount));
  };
  trackDamageStatistics(() => { const runtime = session(); return !runtime || countsDamage(runtime.state); }, queue);
  onDeath(({deadEntity, damageSource}) => {
    // The command that killed the player has counted the death (#1485).
    if (deadEntity.typeId === "minecraft:player" && !countedDeath(deadEntity.id)) queue((deadEntity as Player).name, DEATH_CRITERIA);
    if (!countedKill(deadEntity.id)) for (const [holder, criteria] of killScores(deadEntity, settleDeath(deadEntity, damageSource))) queue(holder, criteria);
  });
  world.afterEvents.playerLeave.subscribe(({playerName}) => {
    queue(playerName, ["minecraft.custom:minecraft.leave_game"]);
  });
  registerUses(queue, javaItem);
  world.afterEvents.playerBreakBlock.subscribe(({player, brokenBlockPermutation, itemStackBeforeBreak}) => {
    const mode = player.getGameMode();
    if (mode !== GameMode.Survival && mode !== GameMode.Adventure) return;
    const tool = itemStackBeforeBreak?.typeId, used = javaItem(itemStackBeforeBreak);
    const criteria: EventCriterion[] = [];
    // Java records tool use regardless of whether the tool can harvest the block, but the mined block only if it can (#1425).
    if (used !== undefined && countsWhenMining(used)) criteria.push(`minecraft.used:minecraft.${used}`);
    const block = minedJavaBlock(mined, brokenBlockPermutation.type.id, () => brokenBlockPermutation.getAllStates());
    const criterion = block !== undefined && countsWithTool(block, tool) ? eventCriterion(`mined:${block.slice("minecraft:".length)}`) : undefined;
    if (criterion) criteria.push(criterion);
    if (criteria.length) queue(player.name, criteria);
  });
}

/** A goat horn cannot sound again for so long, though Bedrock reports each try. */
const hornTicks = 140;
/** `useDuration` counts down from this for bows and tridents. */
const longestUse = 72_000;

/** The actions that Java counts in `minecraft.used`, apart from mining (#2054). */
function registerUses(queue: (holder: string, criteria: readonly EventCriterion[]) => void, javaItem: (stack: ItemStack | undefined) => string | undefined): void {
  const {afterEvents} = world;
  const count = (player: Player, item: string) => queue(player.name, [`minecraft.used:minecraft.${item}`]);
  const horns = new Map<string, number>();
  afterEvents.itemUse.subscribe(({source, itemStack}) => {
    const item = javaItem(itemStack);
    if (item === undefined || !countsInAir(item)) return;
    if (item === "goat_horn") {
      if (system.currentTick < (horns.get(source.id) ?? 0)) return;
      horns.set(source.id, system.currentTick + hornTicks);
    }
    // Java counts the throw of the line and not its return, after which the hook is gone.
    if (item === "fishing_rod" && !source.dimension.getEntities({type: "minecraft:fishing_hook", location: source.location, maxDistance: 64})
      .some(hook => hook.getComponent("minecraft:projectile")?.owner?.id === source.id)) return;
    count(source, item);
  });
  afterEvents.itemCompleteUse.subscribe(({source, itemStack}) => {
    const item = javaItem(itemStack);
    if (item !== undefined && countsWhenEaten(item)) count(source, item);
  });
  afterEvents.itemReleaseUse.subscribe(({source, itemStack, useDuration}) => {
    const item = javaItem(itemStack);
    if (item !== undefined && countsWhenReleased(item, longestUse - useDuration)) count(source, item);
  });
  afterEvents.entityHeal.subscribe(({healedEntity, healSource}) => {
    if (healSource.cause === EntityHealCause.TotemOfUndying && healedEntity.typeId === "minecraft:player") count(healedEntity as Player, "totem_of_undying");
  });
  // Bedrock reports the block that a use places just before the use itself.
  const placed = new Map<string, number>();
  afterEvents.playerPlaceBlock.subscribe(({player}) => { placed.set(player.id, system.currentTick); });
  afterEvents.playerInteractWithBlock.subscribe(({player, block, beforeItemStack, itemStack}) => {
    const item = javaItem(beforeItemStack), places = placed.get(player.id) === system.currentTick;
    placed.delete(player.id);
    if (item !== undefined && countsOnBlock({item, block: block.typeId, placed: places, changed: !sameStack(beforeItemStack, itemStack), sneaking: player.isSneaking, uncountedWaterPlants: versionRules.uncountedWaterPlants})) count(player, item);
  });
  // The weapon can break in the hit, so it is read before. A hit is an attack that hurts: a command only hurts.
  const weapons = new Map<string, {tick: number; item: string | undefined}>(), attacks = new Map<string, {tick: number; victim: string}>();
  world.beforeEvents.entityHurt.subscribe(({damageSource: {cause, damagingEntity: player}}) => {
    if (cause !== EntityDamageCause.entityAttack || player?.typeId !== "minecraft:player") return;
    weapons.set(player.id, {tick: system.currentTick, item: javaItem(player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand))});
  });
  afterEvents.entityHitEntity.subscribe(({damagingEntity: player, hitEntity}) => {
    if (player.typeId === "minecraft:player") attacks.set(player.id, {tick: system.currentTick, victim: hitEntity.id});
  });
  afterEvents.entityHurt.subscribe(({hurtEntity, damageSource: {cause, damagingEntity: player}}) => {
    if (cause !== EntityDamageCause.entityAttack || player?.typeId !== "minecraft:player") return;
    const attack = attacks.get(player.id), weapon = weapons.get(player.id);
    if (attack?.tick !== system.currentTick || attack.victim !== hurtEntity.id || weapon?.tick !== system.currentTick) return;
    attacks.delete(player.id);
    if (weapon.item !== undefined && countsWhenHitting(weapon.item)) count(player as Player, weapon.item);
  });
  afterEvents.playerLeave.subscribe(({playerId}) => { for (const map of [horns, placed, weapons, attacks]) map.delete(playerId); });
}
