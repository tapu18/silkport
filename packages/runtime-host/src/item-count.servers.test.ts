import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BedrockServer } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";
import { expect, it } from "vitest";
import { jsonLines, waitForLog } from "../../bridge/src/poc-kit.ts";

// The number of items that the runtime takes from `emptySlotsCount` is the length of the `Items` it reads slot by slot, for
// every kind of container (#1876). The comparison with Java is scenarios/datapack/container-item-count.json.
const blocks = [
  "hopper", "dispenser", "dropper", "crafter", "barrel", "chest", "trapped_chest", "undyed_shulker_box", "white_shulker_box", "copper_chest",
  "furnace", "blast_furnace", "smoker", "brewing_stand", "jukebox", "lectern", "chiseled_bookshelf", "decorated_pot", "stone",
];
/** Blocks whose `Items` are missing or read another way. Bedrock shows no inventory of a crafter. */
const uncounted = new Set(["crafter", "jukebox", "lectern", "chiseled_bookshelf", "decorated_pot", "stone"]);
type Row = {block: string; fill: string; size: number; used: number; count: number | false | null; items: number | null; inEvent: number | string | null};

it("counts the items of each container like a full read in BDS, also in a read-only event", async () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-item-count-"));
  try {
    writeInitPack(root);
    const pack = join(root, "behavior_packs", "je2be_init"), main = join(pack, "scripts", "main.js");
    renameSync(main, join(pack, "scripts", "runtime.js"));
    writeFileSync(main, `
import { ItemStack, system, world } from "@minecraft/server";
import { RuntimeSession } from "./runtime.js";
const blocks = ${JSON.stringify(blocks)}, rows = [], pending = [];
let refused = "";
const dimension = () => world.getDimension("overworld");
const containerAt = pos => dimension().getBlock(pos).getComponent("minecraft:inventory")?.container;
world.beforeEvents.entityRemove.subscribe(() => {
  // A write shows that the event is read-only.
  const barrel = pending.find(row => row.block === "barrel");
  if (barrel) try { containerAt(barrel.pos).setItem(0, undefined); } catch (error) { refused = String(error); }
  for (const row of pending.splice(0)) {
    try { row.inEvent = containerAt(row.pos)?.emptySlotsCount ?? null; } catch (error) { row.inEvent = String(error); }
  }
});
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "je2be:item_count") return;
  try {
    const {host} = new RuntimeSession(undefined, undefined, {itemIds: [["minecraft:stick", "minecraft:stick"]]}).state;
    const observe = (block, fill, pos) => {
      const at = [pos.x, pos.y, pos.z], container = containerAt(pos), root = host.readBlockNbt("minecraft:overworld", at);
      let used = 0;
      for (let slot = 0; slot < (container?.size ?? 0); slot++) if (container.getItem(slot)) used++;
      const row = {block, fill, pos, size: container?.size ?? 0, used, count: host.countBlockItems("minecraft:overworld", at) ?? null, items: root?.value?.get("Items")?.value.length ?? null};
      rows.push(row); pending.push(row);
    };
    blocks.forEach((block, i) => {
      for (const [z, fill] of ["empty", "last", "full"].entries()) {
        const pos = {x: 1 + 2 * (i % 20), y: 100, z: 2 + 2 * z};
        dimension().setBlockType(pos, "minecraft:" + block);
        const container = containerAt(pos);
        // Some slots, such as those of a bookshelf, refuse a stick.
        for (let slot = 0; slot < (container?.size ?? 0); slot++) if (fill === "full" || fill === "last" && slot === container.size - 1) try { container.setItem(slot, new ItemStack("minecraft:stick", 2)); } catch {}
        observe(block, fill, pos);
      }
    });
    // Two chests that Bedrock joins share 54 slots. The host counts only the half at the position, as Java does (#956).
    for (const x of [1, 2]) dimension().runCommand("setblock " + x + ' 104 2 chest ["minecraft:cardinal_direction"="north"]');
    observe("double", "empty", {x: 1, y: 104, z: 2});
    dimension().spawnEntity("minecraft:armor_stand", {x: 4.5, y: 106, z: 4.5}).remove();
    system.runTimeout(() => console.warn("ITEM_COUNT " + JSON.stringify({rows, refused})), 5);
  } catch (error) { console.warn("ITEM_COUNT " + JSON.stringify({error: String(error), stack: error.stack})); }
});
`);
    const bds = await BedrockServer.start({behaviorPacks: [pack]});
    try {
      expect((await bds.exec("tickingarea add 0 100 0 47 100 15 item_count", "overworld")).result?.successCount).toBe(1);
      for (const x of [4, 40]) await expect.poll(async () => (await bds.request<boolean>("loaded", {pos: [x, 100, 4], dimension: "overworld"})).result, {timeout: 30_000}).toBe(true);
      bds.console("scriptevent je2be:item_count");
      await waitForLog(bds.log, line => line.includes("ITEM_COUNT ")).catch(() => { throw Error(bds.log.join("\n")); });
      const [report] = jsonLines<{rows?: Row[]; refused?: string; error?: string}>(bds.log, "ITEM_COUNT");
      expect(report!.error).toBeUndefined();
      expect(report!.refused).toContain("restricted execution");
      const rows = report!.rows!;
      expect(rows).toHaveLength(blocks.length * 3 + 1);
      for (const row of rows) {
        const name = `${row.block} ${row.fill}`;
        // An empty shulker box has no `Items`.
        const none = row.block.endsWith("shulker_box") && row.fill === "empty";
        expect(row.count, name).toBe(uncounted.has(row.block) ? null : none ? false : row.used);
        if (row.count !== null) expect(row.items, name).toBe(row.count === false ? null : row.count);
        expect(row.inEvent, name).toBe(row.size ? row.size - row.used : null);
      }
      expect(rows.find(row => row.block === "double")).toMatchObject({size: 54, count: 0, items: 0});
      for (const [block, size] of [["hopper", 5], ["dispenser", 9], ["barrel", 27]]) expect(rows.find(row => row.block === block && row.fill === "full")).toMatchObject({size, used: size});
    } finally { await bds.stop(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
});
