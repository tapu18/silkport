// 中身入りの容器に、中身を書かない同じ状態のブロックを重ねたとき、BE に中身が残るか（#957）。
// `scriptevent probe:containers go` を受けて CONTAINER_REPLACE を1行ずつ出す。
import { BlockVolume, ItemStack, system, world } from "@minecraft/server";

const dimension = () => world.getDimension("overworld");
const run = (command: string): number | string => { try { return dimension().runCommand(command).successCount; } catch (error) { return String(error); } };
const [x, y, z] = [8, 80, 8], at = `${x} ${y} ${z}`;
const block = (px = x) => dimension().getBlock({x: px, y, z})!;
const container = (px = x) => block(px).getComponent("minecraft:inventory")!.container!;
/** `apple 5` in the last slot, or "empty". */
const held = (px = x) => {
  const inside = block(px).getComponent("minecraft:inventory")?.container;
  if (!inside) return null;
  return Array.from({length: inside.size}, (_, slot) => inside.getItem(slot)).filter(stack => stack !== undefined).map(stack => `${stack.typeId.replace("minecraft:", "")} ${stack.amount}`).join(",") || "empty";
};
const put = (id: string, px = x, item = "apple", amount = 5) => {
  run(`setblock ${px} ${y} ${z} ${id}`);
  const inside = container(px);
  inside.setItem(inside.size - 1, new ItemStack(`minecraft:${item}`, amount));
};
const same = (id: string) => () => run(`setblock ${at} ${id}`);
const barrel = 'barrel ["facing_direction"=1,"open_bit"=false]', turned = 'barrel ["facing_direction"=2,"open_bit"=false]';

/** Every case starts with five apples in the container `id` at the position. */
const cases: Record<string, {id: string; act: () => unknown}> = {
  ...Object.fromEntries(["chest", "trapped_chest", "barrel", "hopper", "dispenser", "dropper", "furnace", "smoker", "blast_furnace", "brewing_stand", "undyed_shulker_box", "white_shulker_box", "copper_chest", "waxed_copper_chest"]
    .map(id => [`setblock ${id}`, {id, act: same(id)}])),
  "setblock with states": {id: barrel, act: same(barrel)},
  "setblock replace": {id: barrel, act: same(barrel + " replace")},
  "setblock keep": {id: barrel, act: same(barrel + " keep")},
  "setblock destroy": {id: barrel, act: same(barrel + " destroy")},
  "setblock turned": {id: barrel, act: same(turned)},
  "setblock open": {id: barrel, act: same('barrel ["facing_direction"=1,"open_bit"=true]')},
  "setblock lit furnace": {id: "furnace", act: same("lit_furnace")},
  "setblock other dye": {id: "white_shulker_box", act: same("red_shulker_box")},
  "execute unless block": {id: barrel, act: () => run(`execute unless block ${at} ${barrel} run setblock ${at} ${barrel}`)},
  "execute unless block, turned": {id: barrel, act: () => run(`execute unless block ${at} ${turned} run setblock ${at} ${turned}`)},
  "setPermutation": {id: barrel, act: () => block().setPermutation(block().permutation)},
  "fill": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${barrel}`)},
  "fill turned": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${turned}`)},
  "fill one": {id: barrel, act: () => run(`fill ${at} ${at} ${barrel}`)},
  "fill keep": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${barrel} keep`)},
  "fill outline": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${barrel} outline`)},
  "fill hollow": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${barrel} hollow`)},
  "fill destroy": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${barrel} destroy`)},
  "fill replace barrel": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${barrel} replace barrel`)},
  "fill replace air": {id: barrel, act: () => run(`fill 7 80 8 9 80 8 ${barrel} replace air`)},
  "fillBlocks": {id: barrel, act: () => dimension().fillBlocks(new BlockVolume({x: 7, y, z}, {x: 9, y, z}), block().permutation).getCapacity()},
  "fillBlocks excluding": {id: barrel, act: () => dimension().fillBlocks(new BlockVolume({x: 7, y, z}, {x: 9, y, z}), block().permutation, {blockFilter: {excludePermutations: [block().permutation]}}).getCapacity()},
  "clone empty": {id: barrel, act: () => { run(`setblock 20 80 8 ${barrel}`); return run(`clone 20 80 8 20 80 8 ${at}`); }},
  "clone empty turned": {id: barrel, act: () => { run(`setblock 20 80 8 ${turned}`); return run(`clone 20 80 8 20 80 8 ${at}`); }},
  "clone masked": {id: barrel, act: () => { run(`setblock 20 80 8 ${barrel}`); return run(`clone 20 80 8 20 80 8 ${at} masked`); }},
  "clone full": {id: barrel, act: () => { put(barrel, 20, "bone", 3); return run(`clone 20 80 8 20 80 8 ${at}`); }},
  "clone equal": {id: barrel, act: () => { put(barrel, 20); return run(`clone 20 80 8 20 80 8 ${at}`); }},
};

system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:containers") return;
  for (const [name, {id: placed, act}] of Object.entries(cases)) {
    run("fill 6 79 7 10 81 9 air"); run("setblock 20 80 8 air");
    await system.waitTicks(1);
    let result: unknown, before: unknown, after: unknown;
    try { put(placed); before = held(); result = act() ?? null; after = held(); } catch (error) { result = String(error); }
    const type = block().typeId.replace("minecraft:", "");
    await system.waitTicks(1);
    for (const item of dimension().getEntities({type: "minecraft:item"})) item.remove();
    console.log(`CONTAINER_REPLACE ${JSON.stringify({name, before, result, after, type, later: held()})}`);
  }
  // Command blocks with the raw commands come from record.ts.
  for (const index of [0, 1, 2]) {
    run("fill 6 79 7 10 81 9 air");
    await system.waitTicks(2);
    put(barrel);
    run(`structure load je2be:cb_${index} 12 80 8`);
    await system.waitTicks(10);
    console.log(`CONTAINER_REPLACE ${JSON.stringify({name: `command block ${index}`, before: "apple 5", after: held()})}`);
    run("setblock 12 80 8 air");
  }
  console.log(`CONTAINER_REPLACE ${JSON.stringify({name: "end"})}`);
});
