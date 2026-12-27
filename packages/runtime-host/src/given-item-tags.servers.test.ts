import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths, rewriteResources, type Vec3 } from "@je2be/bridge";
import { collectWarnings, convertWorld, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { loadScenarioDatapack, startScenarioJava, type ScenarioJavaVersion } from "../../bridge/src/scenario/datapack.ts";

// #1643: `give` of a Java 1.20.4 pack with keys of the item NBT that became components. No test player joins 1.20.4, so 1.20.4
// puts the same item arguments into a chest, and Java 26.3 opens that world and says what they became.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const bot = "GiveBot", chest: Vec3 = [8, -59, 8];
const items = [
  `iron_pickaxe{HideFlags:63,Unbreakable:1b,Damage:7,CanDestroy:["minecraft:glass"],Enchantments:[{id:"minecraft:efficiency",lvl:3s}],display:{Name:'{"text":"Pick","color":"red"}',Lore:['{"text":"one"}','"two"']}}`,
  `gold_block{CanPlaceOn:["minecraft:emerald_block"],display:{Name:'"Block"'}}`,
  `written_book{title:"Route",author:"Guide",pages:['{"text":"first"}','"second"']}`,
  `enchanted_book{StoredEnchantments:[{id:"minecraft:mending",lvl:1s}]}`,
];
/** The repair cost has no conversion, so the line fails and the report names the key. */
const lost = `give ${bot} iron_sword{RepairCost:3,Unbreakable:1b}`;
const datapack = {functions: {"probe:give": [...items.map(item => `give ${bot} ${item}`), lost]}};
interface Held {id: string; name?: string; lore: string[]; damage: number; unbreakable: boolean; canBreak: string[]; canPlaceOn: string[]; enchantments: Record<string, number>; pages: string[]}

type Json = null | string | number | boolean | Json[] | {[key: string]: Json};
const text = (value: Json): string => typeof value === "string" ? value : String((value as {text: string}).text);
function javaHeld({id, components}: {id: string; components: Record<string, Json>}): Held {
  const get = (key: string) => components["minecraft:" + key];
  const blocks = (key: string) => [get(key) ?? []].flat().map(predicate => (predicate as {blocks: string}).blocks).sort();
  const book = get("written_book_content") as {pages: Json[]} | undefined, name = get("custom_name");
  return {id, ...(name !== undefined && {name: text(name)}), lore: ((get("lore") ?? []) as Json[]).map(text), damage: Number(get("damage") ?? 0),
    unbreakable: get("unbreakable") !== undefined, canBreak: blocks("can_break"), canPlaceOn: blocks("can_place_on"),
    enchantments: (get("enchantments") ?? get("stored_enchantments") ?? {}) as Record<string, number>,
    pages: (book?.pages ?? []).map(page => text((page as {raw?: Json}).raw ?? page))};
}

it("gives the items of a 1.20.4 function with the data that newer Java gives them (#1643)", async () => {
  const source = javaGrammarSources().find(({version}) => version === "1.20.4")!, runtime = await setupJavaGrammar(source);
  const version: ScenarioJavaVersion = {runtime, packFormat: runtime.packFormat, packMinor: 0, functionDirectory: "functions"};
  const work = mkdtempSync(join(tmpdir(), "je2be-give-tags-"));
  try {
    const input = join(work, "java"), filled = join(work, "filled"), converted = join(work, "converted");
    const old = await startScenarioJava(datapack, version);
    try {
      await loadScenarioDatapack(old, datapack, [], version);
      await old.dump({});
      cpSync(old.worldDirectory, input, {recursive: true});
      expect(await old.exec(`setblock ${chest.join(" ")} chest`)).toContain("Changed the block");
      for (const [slot, item] of items.entries()) expect(await old.exec(`item replace block ${chest.join(" ")} container.${slot} with ${item}`)).toContain("Replaced");
      await old.dump({});
      cpSync(old.worldDirectory, filled, {recursive: true});
    } finally { await old.stop(); }

    let java: Held[];
    const server = await JavaServer.start({world: filled, forceload: [0, 0, 15, 15]});
    try {
      // The write makes 26.3 save the chunk in its own form.
      expect(await server.exec(`item replace block ${chest.join(" ")} container.26 with stone`)).toContain("Replaced");
      const [block] = (await server.dump({blocks: {from: chest}})).blocks!;
      const stacks = (block!.nbt as {Items: (Parameters<typeof javaHeld>[0] & {Slot: number})[]}).Items;
      java = stacks.filter(({Slot}) => Slot !== 26).sort((a, b) => a.Slot - b.Slot).map(javaHeld);
    } finally { await server.stop(); }
    expect(java).toHaveLength(items.length);

    const report = convertWorld(input, converted, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    const failed = collectWarnings(report).filter(({severity, what}) => severity === "action" && what?.startsWith("give"));
    expect(failed).toEqual([expect.objectContaining({code: "CMD_VERSION_UPGRADE", what: lost, detail: expect.stringContaining("'RepairCost'")})]);
    const pack = join(converted, "behavior_packs/je2be_init");
    const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies.push({module_name: "@minecraft/server-gametest", version: "1.0.0-beta"});
    manifest.modules.find((m: {type: string}) => m.type === "script").entry = "scripts/probe.js";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(pack, "scripts/probe.js"), `
import { GameMode, system, world } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";
import * as main from "./main.js";
const plain = text => text.replace(/§./g, ""), full = id => id.includes(":") ? id : "minecraft:" + id, ids = list => list.map(full).sort();
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
 if (id !== "probe:give") return;
 try {
  const dim = world.getDimension("overworld");
  while (!main.session || !dim.getBlock({x: 8, y: -60, z: 8})) await system.waitTicks(1);
  const p = spawnSimulatedPlayer({dimension: dim, x: 8.5, y: -60, z: 8.5}, "${bot}", GameMode.Survival);
  await system.waitTicks(5);
  const source = "function probe:give";
  main.session.execute({source, context: [], command: {name: "function", nodes: [{kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id: "probe:give", tag: false}}]}});
  await system.waitTicks(20);
  const slots = p.getComponent("minecraft:inventory").container;
  const held = Array.from({length: slots.size}, (_, slot) => slots.getItem(slot)).filter(stack => stack).map(stack => {
   const book = stack.getComponent("minecraft:book"), durability = stack.getComponent("minecraft:durability");
   return {id: stack.typeId, ...(stack.nameTag !== undefined && !book && {name: plain(stack.nameTag)}), lore: stack.getLore().map(plain),
    damage: durability?.damage ?? 0, unbreakable: durability?.unbreakable ?? false, canBreak: ids(stack.getCanDestroy()), canPlaceOn: ids(stack.getCanPlaceOn()),
    enchantments: Object.fromEntries((stack.getComponent("minecraft:enchantable")?.getEnchantments() ?? []).map(({type, level}) => [full(type.id), level])),
    pages: book ? book.contents.map(plain) : []};
  });
  console.warn("GIVE_RESULT " + JSON.stringify(held));
 } catch (e) { console.warn("GIVE_ERROR " + e + e.stack); }
});
`);
    const bds = await BedrockServer.start({world: converted, betaApis: true, worldSettings: "preserve"});
    try {
      await bds.exec("tickingarea add 0 0 0 15 0 15 give_probe");
      bds.console("scriptevent probe:give run");
      const line = await bds.waitForLog(l => /GIVE_(RESULT|ERROR)/.test(l), 60_000, "given items");
      expect(line).not.toContain("GIVE_ERROR");
      expect(JSON.parse(line.split("GIVE_RESULT ")[1]!)).toEqual(java);
    } finally { await bds.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 300_000);
