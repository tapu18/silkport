// 落下アイテムがまとまる条件（#2022）。`scriptevent probe:merge <op>` を受けて ITEM_MERGE を出す。
import { GameMode, ItemLockMode, ItemStack, system, world, type Entity, type Vector3 } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";

const dimension = () => world.getDimension("overworld");
const floor = -60;
type Edit = (stack: ItemStack) => void;
const apple = (amount = 1, edit?: Edit) => { const stack = new ItemStack("minecraft:apple", amount); edit?.(stack); return stack; };
const drop = (stack: ItemStack, at: Vector3): Entity => {
  const item = dimension().spawnItem(stack, at);
  item.clearVelocity();
  return item;
};
const amount = (item: Entity) => item.isValid ? item.getComponent("minecraft:item")!.itemStack.amount : 0;
const hidden = (value: string) => [{translate: "§r", with: [value]}];

/** Two items, and the amounts they have after 60 ticks. An amount of 0 is an item that is gone. */
interface Pair { stacks: [ItemStack, ItemStack]; offset?: Partial<Vector3>; edit?: (items: [Entity, Entity]) => void; each?: (items: [Entity, Entity]) => void; later?: number }
const pairs: Record<string, () => Pair> = {
  same: () => ({stacks: [apple(), apple()]}),
  "different amounts": () => ({stacks: [apple(2), apple(5)]}),
  "sum of 64": () => ({stacks: [apple(32), apple(32)]}),
  "sum of 65": () => ({stacks: [apple(32), apple(33)]}),
  "second after 40 ticks": () => ({stacks: [apple(2), apple(1)], later: 40}),
  ...Object.fromEntries([0.25, 0.5, 0.7, 0.8, 1, 1.25, 1.5].map(x => [`${x} apart`, () => ({stacks: [apple(), apple()], offset: {x}})] as [string, () => Pair])),
  ...Object.fromEntries([0.25, 0.5, 1].map(y => [`${y} above, floating`, () => ({stacks: [apple(), apple()], offset: {y}, each: float})] as [string, () => Pair])),
  floating: () => ({stacks: [apple(), apple()], each: float}),
  "entity tag": () => ({stacks: [apple(), apple()], edit: ([, b]) => { b.addTag("x"); }}),
  "entity name": () => ({stacks: [apple(), apple()], edit: ([a, b]) => { a.nameTag = "a"; b.nameTag = "b"; }}),
  "entity property": () => ({stacks: [apple(), apple()], edit: ([a, b]) => { a.setDynamicProperty("n", 1); b.setDynamicProperty("n", 2); }}),
  "stack name": () => ({stacks: [apple(1, s => { s.nameTag = "a"; }), apple(1, s => { s.nameTag = "b"; })]}),
  "stack lore": () => ({stacks: [apple(1, s => s.setLore(["a"])), apple(1, s => s.setLore(["b"]))]}),
  "hidden lore": () => ({stacks: [apple(1, s => s.setLore(hidden("a"))), apple(1, s => s.setLore(hidden("b")))]}),
  "same hidden lore": () => ({stacks: [apple(1, s => s.setLore(hidden("a"))), apple(1, s => s.setLore(hidden("a")))]}),
  "keepOnDeath": () => ({stacks: [apple(1, s => { s.keepOnDeath = true; }), apple()]}),
  "lockMode": () => ({stacks: [apple(1, s => { s.lockMode = ItemLockMode.inventory; }), apple()]}),
  "same lockMode": () => ({stacks: [0, 1].map(() => apple(1, s => { s.lockMode = ItemLockMode.inventory; })) as [ItemStack, ItemStack]}),
  "canPlaceOn": () => ({stacks: [apple(1, s => s.setCanPlaceOn(["minecraft:stone"])), apple(1, s => s.setCanPlaceOn(["minecraft:dirt"]))]}),
  "canDestroy order": () => ({stacks: [apple(1, s => s.setCanDestroy(["minecraft:stone", "minecraft:dirt"])), apple(1, s => s.setCanDestroy(["minecraft:dirt", "minecraft:stone"]))]}),
};
function float(items: [Entity, Entity]): void {
  for (const item of items) if (item.isValid) { item.clearVelocity(); item.applyImpulse({x: 0, y: 0.04, z: 0}); }
}

const operations = {
  async pairs() {
    dimension().runCommand(`fill 0 ${floor} 0 60 ${floor} 60 stone`);
    await system.waitTicks(2);
    return Object.fromEntries(await Promise.all(Object.entries(pairs).map(async ([name, make], index) => {
      const {stacks, offset = {}, edit, each, later = 0} = make();
      const at = {x: 4.5 + index % 8 * 7, y: floor + (each ? 3 : 1), z: 4.5 + Math.floor(index / 8) * 7};
      const a = drop(stacks[0], at);
      if (later) await system.waitTicks(later);
      const b = drop(stacks[1], {x: at.x + (offset.x ?? 0), y: at.y + (offset.y ?? 0), z: at.z});
      edit?.([a, b]);
      let gone: number | null = null;
      for (let tick = 1; tick <= 60; tick++) {
        each?.([a, b]);
        await system.waitTicks(1);
        if (gone === null && !(a.isValid && b.isValid)) gone = tick;
      }
      const result = {amounts: [amount(a), amount(b)], gone};
      for (const item of [a, b]) if (item.isValid) item.remove();
      return [name, result];
    })));
  },
  /** Whether a script can clean a marked stack in the tick that a player picks it up. */
  async pickup() {
    const at = {x: 30.5, y: floor + 1, z: 50.5};
    const player = spawnSimulatedPlayer({dimension: dimension(), ...at}, "merger", GameMode.Survival);
    await system.waitTicks(10);
    const container = player.getComponent("minecraft:inventory")!.container!;
    container.setItem(3, apple(5));
    const before: number[] = [], after: unknown[] = [];
    const first = world.beforeEvents.entityItemPickup.subscribe(() => { before.push(system.currentTick); });
    const second = world.afterEvents.entityItemPickup.subscribe(({items}) => {
      const slots = Array.from({length: container.size}, (_, slot) => [slot, container.getItem(slot)] as const).flatMap(([slot, stack]) => stack ? [[slot, stack.amount, stack.getLore().length]] : []);
      after.push({items: items.map(stack => [stack.amount, stack.getLore().length]), slots, sameTick: before.at(-1) === system.currentTick});
    });
    const spawned = system.currentTick;
    drop(apple(2, s => s.setLore(hidden("mark"))), at);
    for (let tick = 0; tick < 100 && !after.length; tick++) await system.waitTicks(1);
    world.beforeEvents.entityItemPickup.unsubscribe(first);
    world.afterEvents.entityItemPickup.unsubscribe(second);
    return {delay: (before[0] ?? NaN) - spawned, after};
  },
};
export type Operation = keyof typeof operations;

system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
  if (id !== "probe:merge") return;
  let reply;
  try {
    while (![0, 60].every(x => [0, 60].every(z => dimension().isChunkLoaded({x, y: floor, z})))) await system.waitTicks(1);
    reply = {op: message, result: await operations[message as Operation]()};
  } catch (error) { reply = {op: message, error: String(error) + (error as Error).stack}; }
  console.warn("ITEM_MERGE " + JSON.stringify(reply));
});
