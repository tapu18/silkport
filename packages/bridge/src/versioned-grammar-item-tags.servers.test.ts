import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { CommandParser, normalize1_20_5ItemsAndText, parseSnbt, toCommandIR, type NbtTag } from "@je2be/core";
import { javaGrammarSources, loadGrammarTree, setupJavaGrammar } from "@je2be/converter";
import { JavaServer } from "./java.ts";

/** The `Item` of a summoned item in Java 1.20.4 (#1606). */
const CASES: Record<string, string> = {
  "breakable and placeable blocks": '{id:"minecraft:iron_pickaxe",Count:1b,tag:{CanDestroy:["minecraft:stone","oak_log[axis=x]","#minecraft:logs","minecraft:oak_stairs[ facing = north , half=top ]"],CanPlaceOn:["dirt"]}}',
  "hidden breakable blocks": '{id:"minecraft:iron_pickaxe",Count:1b,tag:{HideFlags:63,Unbreakable:1b,CanDestroy:["stone"],CanPlaceOn:["dirt"],Enchantments:[{id:"minecraft:sharpness",lvl:2s}]}}',
  "empty lists": '{id:"minecraft:iron_pickaxe",Count:1b,tag:{CanDestroy:[],CanPlaceOn:[],Enchantments:[],display:{Lore:[]}}}',
  "name and lore": `{id:"minecraft:stick",Count:3b,tag:{display:{Name:'{"text":"Key","color":"red"}',Lore:['{"text":"one"}','"two"']}}}`,
  "colored": '{id:"minecraft:leather_boots",Count:1b,tag:{HideFlags:64,display:{color:255}}}',
  "unbreakable and own data": '{id:"minecraft:iron_sword",Count:1b,tag:{Unbreakable:1b,key:7s,CustomModelData:3,Damage:5}}',
  "false and zero": '{id:"minecraft:iron_sword",Count:1b,tag:{Unbreakable:0b,Damage:0,HideFlags:0}}',
  "enchantments": '{id:"minecraft:iron_sword",Count:1b,tag:{Enchantments:[{id:"sharpness",lvl:3s},{id:"minecraft:unbreaking",lvl:1}]}}',
  "glint": '{id:"minecraft:stick",Count:1b,tag:{Enchantments:[{}]}}',
  "stored enchantments": '{id:"minecraft:enchanted_book",Count:1b,tag:{StoredEnchantments:[{id:"minecraft:mending",lvl:1s}]}}',
  "written book": `{id:"minecraft:written_book",Count:1b,tag:{title:"Route",author:"Guide",generation:1,resolved:1b,pages:['{"text":"first"}','"second"']}}`,
  "book without an author": `{id:"minecraft:written_book",Count:1b,tag:{title:"Route",pages:['{"text":"first"}']}}`,
  "book without pages": '{id:"minecraft:written_book",Count:1b,tag:{title:"Route",author:"Guide"}}',
  "book with pages only": `{id:"minecraft:written_book",Count:1b,tag:{pages:['{"text":"first"}']}}`,
  "writable book": '{id:"minecraft:writable_book",Count:1b,tag:{pages:["first","second"]}}',
  "hidden banner": '{id:"minecraft:white_banner",Count:1b,tag:{HideFlags:32,BlockEntityTag:{Patterns:[{Color:5,Pattern:"mr"}]}}}',
  "potion": '{id:"minecraft:splash_potion",Count:1b,tag:{Potion:"minecraft:swiftness",CustomPotionColor:255,custom_potion_effects:[{id:"minecraft:instant_damage",amplifier:28b,duration:-1}]}}',
  "tipped arrow": '{id:"minecraft:tipped_arrow",Count:2b,tag:{custom_potion_effects:[{id:"minecraft:speed",duration:100}]}}',
  "empty tag": '{id:"minecraft:stick",Count:1b,tag:{}}',
  "no id prefix": '{id:"stick",Count:2b}',
};
/** Java 1.20.4 has no such stack. */
const EMPTY = { "no count": '{id:"minecraft:stick"}', "count 0": '{id:"minecraft:stick",Count:0b}', "newer count": '{id:"minecraft:stick",count:2}' };

/** The same items as an argument of `give` and `item replace`, put into a chest (#1643). */
const chest = "8 -59 8";
const slotLine = (slot: number, item: string) => `item replace block ${chest} container.${slot} with ${item}`;
function itemArgument(item: string): string {
  const stack = parseSnbt(item), id = stack.type === "compound" && stack.value.get("id")?.value, tag = stack.type === "compound" && stack.value.get("tag");
  return `${String(id)}${tag ? snbt(tag) : ""}`;
}

const line = (tag: string, item: string) => `summon item 3 -59 3 {Tags:["${tag}"],NoGravity:1b,PickupDelay:32767s,Age:-32768s,Item:${item}}`;
type Json = null | string | number | boolean | Json[] | { [key: string]: Json };
const plain = (tag: NbtTag): Json => tag.type === "compound" ? Object.fromEntries([...tag.value].map(([key, value]) => [key, plain(value)]))
  : tag.type === "list" ? tag.value.map(plain) : typeof tag.value === "string" ? tag.value : `${tag.type}:${String(tag.value)}`;
const suffixes: Record<string, string> = { byte: "b", short: "s", int: "" };
/** SNBT of the types that the cases use. */
const snbt = (tag: NbtTag): string => tag.type === "compound" ? `{${[...tag.value].map(([key, value]) => `${JSON.stringify(key)}:${snbt(value)}`).join(",")}}`
  : tag.type === "list" ? `[${tag.value.map(snbt).join(",")}]` : typeof tag.value === "string" ? JSON.stringify(tag.value) : `${String(tag.value)}${suffixes[tag.type]!}`;

it("gives a summoned item the components that Java 1.20.5 gives it when it opens the world, and the same as an item argument (#1606, #1643)", async () => {
  const [old, next] = await Promise.all(["1.20.4", "1.20.5"].map(version => setupJavaGrammar(javaGrammarSources().find(source => source.version === version)!)));
  const parser = new CommandParser(loadGrammarTree(old!), old!);
  const work = mkdtempSync(join(tmpdir(), "je2be-item-tags-"));
  let server: JavaServer | undefined;
  try {
    server = await JavaServer.start({ runtime: old!, forceload: [0, 0, 15, 15] });
    const names = Object.keys(CASES);
    for (const [index, item] of Object.values(CASES).entries()) expect(await server.exec(line(`old${index}`, item)), item).toMatch(/Summoned/);
    for (const [index, item] of Object.values(EMPTY).entries()) {
      await server.exec(line(`none${index}`, item));
      expect(await server.exec(`data get entity @e[tag=none${index},limit=1] Item`), item).toMatch(/No entity was found/);
    }
    await server.exec(`setblock ${chest} chest`);
    for (const [index, item] of Object.values(CASES).entries()) expect(await server.exec(slotLine(index, itemArgument(item))), item).toMatch(/Replaced/);
    const world = server.worldDirectory;
    await server.stop(); server = undefined;
    cpSync(world, join(work, "world"), { recursive: true });

    server = await JavaServer.start({ runtime: next!, world: join(work, "world"), forceload: [0, 0, 15, 15] });
    const read = async (tag: string): Promise<Json> => {
      const reply = await server!.exec(`data get entity @e[tag=${tag},limit=1] Item`), value = /entity data: ([\s\S]*)$/.exec(reply.trim())?.[1];
      return value === undefined ? reply : plain(parseSnbt(value));
    };
    const readSlot = async (slot: number): Promise<Json> => {
      const reply = await server!.exec(`data get block ${chest} Items[{Slot:${slot}b}]`), value = /block data: ([\s\S]*)$/.exec(reply.trim())?.[1];
      return value === undefined ? reply : plain(parseSnbt(value));
    };
    const upgraded: Record<string, Json> = {}, converted: Record<string, Json> = {}, oldSlots: Record<string, Json> = {}, newSlots: Record<string, Json> = {};
    for (const [index, name] of names.entries()) {
      const command = line(`new${index}`, CASES[name]!), parsed = parser.parse(command);
      if (!parsed.ok) throw new Error(parsed.error.message);
      const result = normalize1_20_5ItemsAndText(toCommandIR(command, parsed.nodes)), value = result.ok && result.ir.command!.nodes.find(node => node.value?.kind === "nbt")?.value;
      if (!value || value.kind !== "nbt" || value.value.type !== "compound") throw new Error(name);
      const item = snbt(value.value.value.get("Item")!);
      const reply = await server.exec(line(`new${index}`, item));
      upgraded[name] = await read(`old${index}`);
      converted[name] = /Summoned/.test(reply) ? await read(`new${index}`) : `${item}: ${reply}`;

      const source = slotLine(index, itemArgument(CASES[name]!)), read4 = parser.parse(source);
      if (!read4.ok) throw new Error(read4.error.message);
      const slot = normalize1_20_5ItemsAndText(toCommandIR(source, read4.nodes)), stack = slot.ok && slot.ir.command!.nodes.find(node => node.value?.kind === "item")?.value;
      if (!stack || stack.kind !== "item") throw new Error(`${name}: ${slot.ok ? "no item" : slot.reason}`);
      oldSlots[name] = await readSlot(index);
      const argument = `${stack.id}[${stack.components.map(({ key, value }) => `${key}=${snbt(value!)}`).join(",")}]`;
      const placed = await server.exec(`item replace block ${chest} container.${index} with air`) && await server.exec(slotLine(index, argument));
      newSlots[name] = /Replaced/.test(placed) ? await readSlot(index) : `${argument}: ${placed}`;
    }
    const slotOf = (name: string) => `byte:${names.indexOf(name)}`;
    for (const [stacks, slot] of [[upgraded, () => ({})], [oldSlots, (name: string) => ({ Slot: slotOf(name) })]] as const) {
      // The upgrade reads empty lists as any block and as a glint, though 1.20.4 breaks, places and shows nothing with them.
      const any = { predicates: [{}] };
      expect(stacks["empty lists"]).toEqual({ id: "minecraft:iron_pickaxe", count: "int:1", ...slot("empty lists"), components: {
        "minecraft:can_break": any, "minecraft:can_place_on": any, "minecraft:enchantment_glint_override": "byte:1" } });
      stacks["empty lists"] = { id: "minecraft:iron_pickaxe", count: "int:1", ...slot("empty lists") };
      // Hiding the attributes only changes the tooltip.
      const { components } = stacks["hidden breakable blocks"] as { components: { [key: string]: Json } };
      expect(components["minecraft:attribute_modifiers"]).toEqual({ show_in_tooltip: "byte:0", modifiers: [] });
      delete components["minecraft:attribute_modifiers"];
    }
    expect(converted).toEqual(upgraded);
    expect(newSlots).toEqual(oldSlots);
  } finally {
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  }
}, 300_000);
