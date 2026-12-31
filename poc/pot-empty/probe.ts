// 中身入りの飾り壺を、同じ状態の空の壺を clone で重ねて空にできるか（#1921）。`scriptevent probe:empty go` を受けて POT_EMPTY を1行ずつ出す。
import { ItemStack, system, world, type Entity } from "@minecraft/server";

const dimension = () => world.getDimension("overworld");
const run = (command: string): number | string => { try { return dimension().runCommand(command).successCount; } catch (error) { return String(error); } };
const [x, y, z] = [8, 80, 8], at = `${x} ${y} ${z}`, spot = "20 100 8", spotAt = {x: 20, y: 100, z: 8};
const block = () => dimension().getBlock({x, y, z})!;
const items = (): Entity[] => dimension().getEntities({type: "minecraft:item"});
const stackOf = (entity: Entity) => entity.getComponent("minecraft:item")!.itemStack;
const clear = () => { for (const item of items()) item.remove(); };
/** 置いた無地の壺を、壊さずにデータごと取ったものと、壊して落としたもの。スクリプトで作った ItemStack とは重ねられない */
let blank: {taken: ItemStack; dropped: ItemStack};
function readBlank() {
  run(`setblock ${spot} decorated_pot`);
  const taken = dimension().getBlock(spotAt)!.getItemStack(1, true)!;
  clear();
  run(`setblock ${spot} air destroy`);
  blank = {taken, dropped: stackOf(items()[0]!)};
  clear();
}
/** 壊して落ちたもの。模様のある壺は、無地の壺と重ねられない */
const broken = (at: string) => {
  clear();
  run(`setblock ${at} air destroy`);
  const found = items().map(stackOf).map(stack => `${stack.typeId.replace("minecraft:", "")} ${stack.amount}${stack.typeId === blank.dropped.typeId ? stack.isStackableWith(blank.dropped) ? " plain" : " sherds" : ""}`).sort();
  clear();
  return found;
};

const ways: Record<string, (wet: boolean) => unknown> = {
  "none": () => null,
  "clone empty pot": wet => {
    dimension().setBlockPermutation(spotAt, block().permutation);
    const result = run(`clone ${spot} ${spot} ${at}`);
    if (wet) block().setWaterlogged(true);
    run(`setblock ${spot} air`);
    return result;
  },
  "air and back": () => { const {permutation} = block(); block().setType("minecraft:air"); clear(); block().setPermutation(permutation); return null; },
};

system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:empty") return;
  readBlank();
  console.log(`POT_EMPTY ${JSON.stringify({way: "blank", withScriptStack: blank.dropped.isStackableWith(new ItemStack("minecraft:decorated_pot")), takenWithDropped: blank.taken.isStackableWith(blank.dropped)})}`);
  for (const [way, act] of Object.entries(ways)) for (const pot of ["empty", "full", "sherds", "sherds_full"]) for (const wet of [false, true]) {
    run("fill 6 78 6 10 84 10 air");
    run(`fill 7 79 7 9 79 9 stone`);
    await system.waitTicks(3);
    run(`structure load je2be:${pot} ${at}`);
    if (wet) block().setWaterlogged(true); else run(`setblock 8 81 8 torch ["torch_facing_direction"="top"]`);
    await system.waitTicks(3);
    clear();
    const before = {states: block().permutation.getAllStates(), withData: block().getItemStack(1, true)!.isStackableWith(blank.taken)};
    let result: unknown;
    try { result = act(wet) ?? null; } catch (error) { result = String(error); }
    const now = items().map(item => `${stackOf(item).typeId} ${stackOf(item).amount}`), water = block().isWaterlogged;
    const same = JSON.stringify(block().permutation.getAllStates()) === JSON.stringify(before.states);
    await system.waitTicks(10);
    const later = items().map(item => stackOf(item).typeId), torch = wet ? null : dimension().getBlock({x, y: y + 1, z})!.typeId;
    console.log(`POT_EMPTY ${JSON.stringify({way, pot, wet, takenLikeBlank: before.withData, result, now, sameStates: same, water, later, torch, held: broken(at)})}`);
  }
  console.log(`POT_EMPTY ${JSON.stringify({way: "end"})}`);
});
