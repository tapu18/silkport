import { EquipmentSlot, GameMode, ItemStack, system, world, type Entity, type Player } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";

// #1166: what Bedrock does with the equipment of an armor stand that a player takes, swaps or breaks loose.
const dim = () => world.getDimension("overworld");
const wait = (ticks: number) => system.waitTicks(ticks);
const attempt = (f: () => unknown) => { try { return f() ?? null; } catch (error) { return `error: ${error}`; } };
const out = (name: string, value: object) => console.log(`EQUIP_ROW ${JSON.stringify({ name, ...value })}`);
let events: string[] = [];
const log = (text: string) => { events.push(text); };
const describe = (stack: ItemStack | undefined) => stack ? `${stack.typeId.slice(10)}*${stack.amount} damage=${stack.getComponent("minecraft:durability")?.damage ?? "-"} mark=${stack.isStackable ? "-" : stack.getDynamicProperty("probe:mark") ?? "none"}` : "empty";
world.beforeEvents.playerInteractWithEntity.subscribe(({ itemStack }) => log(`before interact ${describe(itemStack)}`));
world.afterEvents.playerInteractWithEntity.subscribe(({ beforeItemStack, itemStack }) => log(`after interact ${describe(beforeItemStack)} -> ${describe(itemStack)}`));
world.beforeEvents.entityRemove.subscribe(({ removedEntity: e }) => { if (e.typeId === "minecraft:armor_stand") log(`before remove mark=${e.getDynamicProperty("probe:mark")}`); });
world.afterEvents.entityRemove.subscribe(({ typeId }) => { if (typeId === "minecraft:armor_stand") log("after remove"); });
world.afterEvents.entitySpawn.subscribe(({ entity }) => { if (entity.isValid && entity.typeId === "minecraft:item") log(`spawn ${describe(entity.getComponent("minecraft:item")?.itemStack)}`); });
world.afterEvents.entityDie.subscribe(({ deadEntity }) => log(`die ${deadEntity.typeId}`));

const slots = { head: "slot.armor.head", chest: "slot.armor.chest", feet: "slot.armor.feet", mainhand: "slot.weapon.mainhand" };
function stand(x: number, z: number, gear: Partial<Record<keyof typeof slots, string>>): Entity {
  const entity = dim().spawnEntity("minecraft:armor_stand", { x: x + 0.5, y: -60, z: z + 0.5 });
  entity.setDynamicProperty("probe:mark", "stand");
  for (const [slot, item] of Object.entries(gear)) entity.runCommand(`replaceitem entity @s ${slots[slot as keyof typeof slots]} 0 ${item}`);
  return entity;
}
const has = (entity: Entity, slot: keyof typeof slots, item: string, rest = "") => entity.isValid ? entity.runCommand(`testfor @s[hasitem={item=${item},location=${slots[slot]}${rest}}]`).successCount : "removed";
function marked(type: string, damage: number, mark?: string): ItemStack {
  const stack = new ItemStack(type);
  const durability = stack.getComponent("minecraft:durability");
  if (durability) durability.damage = damage;
  if (mark) stack.setDynamicProperty("probe:mark", mark);
  return stack;
}
const hand = (player: Player) => player.getComponent("minecraft:equippable")!.getEquipment(EquipmentSlot.Mainhand);
const bag = (player: Player) => { const c = player.getComponent("minecraft:inventory")!.container; return Array.from({ length: c.size }, (_, i) => c.getItem(i)).filter(s => s).map(describe); };

async function run() {
  dim().runCommand("gamerule domobspawning false");
  dim().runCommand("fill 0 -61 0 63 -61 63 obsidian");
  const data = stand(5, 5, { head: "iron_helmet 1 7", mainhand: "iron_sword 1 30" });
  out("data", { seven: has(data, "head", "iron_helmet", ",data=7"), eight: has(data, "head", "iron_helmet", ",data=8"), zero: has(data, "head", "iron_helmet", ",data=0"), any: has(data, "head", "iron_helmet"), sword: has(data, "mainhand", "iron_sword", ",data=30"), plain: has(data, "mainhand", "iron_sword", ",data=0") });
  const at = (x: number) => ({ x, y: -60, z: 57.5 });
  const a = spawnSimulatedPlayer({ ...at(18.5), dimension: dim() }, "ProbeA", GameMode.Survival), b = spawnSimulatedPlayer({ ...at(22.5), dimension: dim() }, "ProbeB", GameMode.Survival);
  await wait(65);
  const cases: [string, Parameters<typeof stand>[2], ItemStack | undefined][] = [
    ["take", { head: "iron_helmet 1 7" }, undefined],
    ["take_hand", { mainhand: "iron_sword 1 30" }, undefined],
    ["put", {}, marked("iron_helmet", 3, "held")],
    ["swap_other", { head: "iron_helmet 1 7" }, marked("golden_helmet", 3, "held")],
    ["swap_same", { head: "iron_helmet 1 7" }, marked("iron_helmet", 3, "held")],
    ["swap_equal", { head: "iron_helmet 1 3" }, marked("iron_helmet", 3)],
    ["stick", { head: "iron_helmet 1 7" }, new ItemStack("minecraft:paper", 5)],
    ["stick_same", { mainhand: "paper 1" }, new ItemStack("minecraft:paper", 5)],
  ];
  for (const [name, gear, held] of cases) for (const aim of [-59.9, -59.2, -58.4]) {
    const entity = stand(20, 58, gear);
    a.getComponent("minecraft:inventory")!.container.clearAll();
    a.teleport(at(18.5), { facingLocation: { x: 20.5, y: aim, z: 58.5 } });
    a.getComponent("minecraft:equippable")!.setEquipment(EquipmentSlot.Mainhand, held);
    await wait(6);
    events = [];
    const direct = attempt(() => a.interactWithEntity(entity));
    const now = describe(hand(a));
    await wait(3);
    const inSlots = Object.fromEntries((["head", "mainhand"] as const).map(slot => [slot, ["iron_helmet", "golden_helmet", "iron_sword", "paper"].flatMap(item => has(entity, slot, item) ? [`${item} ${[0, 3, 7, 30].filter(d => has(entity, slot, item, `,data=${d}`))}`] : [])]));
    out(name, { aim, direct, now, hand: describe(hand(a)), bag: bag(a), slots: inSlots, events });
    if (entity.isValid) entity.remove();
    await wait(1);
  }
  for (const cause of ["attack", "explosion", "void_damage"]) {
    const entity = stand(20, 58, { head: "iron_helmet 1 7", chest: "iron_chestplate 1 2", mainhand: "iron_sword 1 30" });
    for (const [i, player] of [a, b].entries()) player.teleport(at(18.5 + i * 4), { facingLocation: { x: 20.5, y: -59, z: 58.5 } });
    await wait(12);
    events = [];
    const tick = system.currentTick, mark = () => log(`-- tick +${system.currentTick - tick}`);
    if (cause === "attack") { a.attackEntity(entity); b.attackEntity(entity); } else if (cause === "explosion") dim().createExplosion({ x: 22, y: -60, z: 58.5 }, 2, { breaksBlocks: false }); else entity.kill();
    for (let i = 0; i < 4; i++) { mark(); await wait(1); }
    out(cause, { events, left: entity.isValid });
    for (const item of dim().getEntities({ type: "minecraft:item" })) item.remove();
  }
  console.log("EQUIP_DONE");
}
system.afterEvents.scriptEventReceive.subscribe(({ id }) => { if (id === "probe:equip") run().catch(error => console.log(`EQUIP_ERROR ${error} ${error.stack}`)); });
