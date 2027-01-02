// 中身を読む Script API のない容器の複製を空中で壊し、落ちたものから中身を読めるか（#2280）。`scriptevent probe:copy go` を受けて COPY_DROPS を1行ずつ出す。
import { system, world, type Entity } from "@minecraft/server";

const dimension = () => world.getDimension("overworld");
const run = (command: string): number | string => { try { return dimension().runCommand(command).successCount; } catch (error) { return String(error); } };
const at = "8 80 8", spot = "8 100 8";
const blockAt = (y: number) => dimension().getBlock({x: 8, y, z: 8})!;
const items = (): Entity[] => dimension().getEntities({type: "minecraft:item"});
/** 落ちているものを読んで消す。`crafter 1 "名前"` の形 */
const take = () => {
  const found = items().map(entity => {
    const stack = entity.getComponent("minecraft:item")!.itemStack;
    entity.remove();
    return `${stack.typeId.replace("minecraft:", "")} ${stack.amount}${stack.nameTag ? ` "${stack.nameTag}"` : ""}`;
  });
  return found.sort();
};
const states = (y: number) => JSON.stringify(blockAt(y).permutation.getAllStates());

/** 容器と、`replaceitem` で入れるもの。`self` は容器と同じ種類のアイテムを中身にも持つ */
const fills: Record<string, {block: string; items: string[]}> = {
  "crafter empty": {block: "crafter", items: []},
  "crafter": {block: "crafter", items: ["apple 5", "stick 40"]},
  "crafter self": {block: "crafter", items: ["crafter 1", "crafter 3"]},
  "shelf empty": {block: "oak_shelf", items: []},
  "shelf": {block: "oak_shelf", items: ["apple 5", "stick 40", "oak_shelf 1"]},
  "bookshelf empty": {block: "chiseled_bookshelf", items: []},
  "bookshelf": {block: "chiseled_bookshelf", items: ["book 1", "enchanted_book 1"]},
};

system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:copy") return;
  const out = (row: object) => console.log(`COPY_DROPS ${JSON.stringify(row)}`);
  const measure = async (name: string, fill: () => unknown) => {
    for (const tileDrops of [true, false]) {
      world.gameRules.doTileDrops = tileDrops;
      run(`setblock ${at} air`); run(`setblock ${spot} air`);
      await system.waitTicks(3);
      take();
      const filled = fill();
      await system.waitTicks(3);
      const stray = take(), source = blockAt(80).typeId, before = states(80);
      const components = ["minecraft:inventory"].filter(component => blockAt(80).getComponent(component));
      const cloned = run(`clone ${at} ${at} ${spot}`), sameStates = states(100) === before;
      const broke = run(`setblock ${spot} air destroy`), drops = take();
      await system.waitTicks(5);
      const later = take();
      // 元のブロックの中身が残っているか
      const kept = states(80) === before;
      run(`setblock ${at} air destroy`);
      out({name, tileDrops, filled, stray, source, components, cloned, sameStates, broke, drops, later, kept, original: take()});
      // 置き換えで消えること（#2252 の対照）
      fill();
      await system.waitTicks(3);
      take();
      run(`setblock ${at} stone`);
      out({name, tileDrops, way: "setblock stone", drops: take()});
    }
  };
  for (const [name, {block, items: put}] of Object.entries(fills)) {
    await measure(name, () => { run(`setblock ${at} ${block}`); return put.map((item, slot) => run(`replaceitem block ${at} slot.container ${slot} ${item}`)); });
  }
  for (const name of ["crafter", "shelf", "bookshelf"]) await measure(`structure ${name}`, () => run(`structure load je2be:${name} ${at}`));
  world.gameRules.doTileDrops = true;
  // 水の中の容器。複製の場所に水が残るか
  for (const block of ["oak_shelf", "decorated_pot"]) {
    run(`setblock ${at} air`); run(`setblock ${at} ${block}`);
    blockAt(80).setWaterlogged(true);
    await system.waitTicks(3);
    take();
    run(`clone ${at} ${at} ${spot}`);
    const wet = blockAt(100).isWaterlogged;
    run(`setblock ${spot} air destroy`);
    const now = blockAt(100).typeId;
    await system.waitTicks(20);
    out({name: `${block} in water`, copyInWater: wet, drops: take(), now, later: blockAt(100).typeId, below: blockAt(99).typeId});
    run(`fill 2 78 2 14 100 14 air`);
  }
  out({name: "end"});
});
