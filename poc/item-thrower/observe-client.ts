// アイテムを落としたときに BDS の安定版 API に届く通知と、その tick を、接続クライアントの操作ごとに記録する（#1796）。CI では流さない。
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { prepareClientServers } from "../protocol-client.ts";
import { CraftClient, cursor, gridStart, table } from "../recipe-crafted/craft-client.ts";

const script = `
import { ItemStack, system, world } from "@minecraft/server";
let trace = [], since = 0;
const log = (...entry) => trace.push([system.currentTick - since, ...entry]);
const what = e => e.isValid ? e.typeId === "minecraft:item" ? "item*" + e.getComponent("minecraft:item").itemStack.amount + "#" + e.id : e.typeId : "gone";
const show = v => [v.x, v.y, v.z].map(n => n.toFixed(3)).join("/");
const place = item => {
  const player = world.getAllPlayers()[0], head = player.getHeadLocation(), at = item.location;
  return "from the head " + show({x: at.x - head.x, y: at.y - head.y, z: at.z - head.z}) + " velocity " + show(item.getVelocity()) + " view " + show(player.getViewDirection()) + " head above feet " + (head.y - player.location.y).toFixed(3);
};
const health = e => e.isValid ? e.getComponent("minecraft:health")?.currentValue : "invalid";
world.afterEvents.entitySpawn.subscribe(({entity, cause}) => { if (entity.isValid && entity.typeId === "minecraft:item") log("spawn event", what(entity), cause); });
world.afterEvents.entityItemDrop.subscribe(({entity, items}) => log("drop event", what(entity), "health", health(entity), items.map(what).join()));
world.afterEvents.entityDie.subscribe(({deadEntity}) => log("die event", what(deadEntity)));
world.beforeEvents.entityItemPickup.subscribe(({entity, item}) => { log("pickup", what(entity), what(item)); });
const seen = new Set();
system.runInterval(() => {
  for (const item of world.getDimension("overworld").getEntities({type: "minecraft:item"})) if (!seen.has(item.id)) { seen.add(item.id); log("interval sees", what(item), place(item)); }
}, 1);
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id === "probe:start") {
    const {items, full} = JSON.parse(message);
    for (const item of world.getDimension("overworld").getEntities({type: "minecraft:item"})) item.remove();
    const inventory = world.getAllPlayers()[0].getComponent("minecraft:inventory").container;
    inventory.clearAll();
    if (full) for (let slot = items.length; slot < 36; slot++) inventory.setItem(slot, new ItemStack("minecraft:wooden_sword"));
    items.forEach(([item, count], slot) => inventory.setItem(slot, new ItemStack("minecraft:" + item, count)));
    system.runTimeout(() => { trace = []; since = system.currentTick; }, 2);
  }
  if (id === "probe:fill") {
    const inventory = world.getAllPlayers()[0].getComponent("minecraft:inventory").container;
    for (let slot = 0; slot < 36; slot++) inventory.setItem(slot, new ItemStack("minecraft:wooden_sword"));
  }
  if (id === "probe:end") console.log("DROP_TRACE " + JSON.stringify({name: message, trace}));
});
`;
const servers = await prepareClientServers();
const pack = mkdtempSync(join(tmpdir(), "je2be-drop-pack-"));
const { BedrockServer } = await import("../../packages/bridge/src/bedrock.ts");
const { jsonLines } = await import("../../packages/bridge/src/poc-kit.ts");
const name = "DropProbe", client = new CraftClient(name);
let bds: InstanceType<typeof BedrockServer> | undefined;
try {
  mkdirSync(join(pack, "scripts"));
  writeFileSync(join(pack, "scripts/main.js"), script);
  writeFileSync(join(pack, "manifest.json"), JSON.stringify({format_version: 2,
    header: {name: "Drop probe", description: "", uuid: randomUUID(), version: [0, 1, 0], min_engine_version: [1, 26, 70]},
    modules: [{type: "script", language: "javascript", uuid: randomUUID(), version: [0, 1, 0], entry: "scripts/main.js"}],
    dependencies: [{module_name: "@minecraft/server", version: "2.11.0"}]}));
  const server = bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: false});
  await client.join(servers.port());
  await server.exec(`gamemode survival ${name}`);
  await server.exec("fill 6 -61 6 10 -61 12 stone");
  await server.exec(`tp ${name} 8.5 -60 8.5`);
  await delay(1000);
  await server.exec(`setblock ${table.x} ${table.y} ${table.z} crafting_table`);
  await delay(1000);
  const trial = async (title: string, items: [string, number][], run: () => Promise<unknown>, wait = 300, full = false) => {
    server.console(`scriptevent probe:start ${JSON.stringify({items, full})}`);
    await delay(500);
    let status: unknown;
    try { status = await run(); } catch (error) { status = String(error); }
    await delay(wait);
    server.console(`scriptevent probe:end ${title}`);
    await delay(200);
    console.log(title, JSON.stringify(status), "\n   " + jsonLines<{name: string; trace: unknown[][]}>(server.log, "DROP_TRACE").at(-1)?.trace.map(t => t.join(" ")).join("\n   "));
  };
  const sticks: [string, number][] = [["stick", 4]];
  for (const [yaw, pitch] of [[0, 0], [90, 0], [45, -60], [200, 60], [0, 90], [0, 0]]) {
    await server.exec(`tp ${name} 8.5 -60 8.5 ${yaw} ${pitch}`);
    await trial(`drop key, yaw ${yaw}, pitch ${pitch}`, sticks, async () => client.dropKey(0, 1));
  }
  await trial("drop key, the stack, kept on the player", sticks, async () => {
    client.dropKey(0, 4);
    for (let i = 0; i < 60; i++) { server.console(`tp @e[type=item] ${name}`); await delay(50); }
  });
  await trial("cursor out of the screen", sticks, async () => { await client.open("hand"); const s = [await client.move(0, cursor, 4), await client.dropFrom(cursor, 4)]; await client.close(); return s; });
  await trial("close with a full inventory", sticks, async () => { await client.open("table"); const s = await client.move(0, client.grid(gridStart.table), 4); server.console("scriptevent probe:fill"); await delay(300); await client.close(); return s; }, 500);
  await trial("give with a full inventory", [["wooden_sword", 1]], () => server.exec(`give ${name} diamond 3`), 500, true);
  await trial("a block broken by a command", [], () => server.exec("setblock 9 -60 8 air destroy").then(() => server.exec(`setblock ${table.x} ${table.y} ${table.z} air destroy`)));
  await server.exec("summon zombie 10 -60 8");
  await trial("a mob dies", [], () => server.exec("kill @e[type=zombie]"), 1500);
  await trial("the player dies", [["stick", 4], ["diamond", 2]], () => server.exec(`kill ${name}`), 1000);
} catch (error) {
  console.error(bds?.log.slice(-30).join("\n"));
  throw error;
} finally {
  client.leave();
  await bds?.stop();
  servers.dispose();
  rmSync(pack, {recursive: true, force: true});
}
