import { describe, expect, it, vi } from "vitest";
import { CommandParser, nbt, parseSnbt, serializeCommandIR, toCommandIR, type CommandTreeNode, type NbtCompound, type NbtTag } from "@je2be/core";
import * as core from "@je2be/core";
import { collectDisplayModels } from "./display-pack.ts";

vi.mock("@je2be/core", async (original) => {
  const actual = await original<typeof import("@je2be/core")>();
  return { ...actual, deserializeCommandIR: vi.fn(actual.deserializeCommandIR) };
});

const literal = (children?: Record<string, CommandTreeNode>): CommandTreeNode => ({type: "literal", ...(children ? {children} : {executable: true})});
const arg = (parser: string, children?: Record<string, CommandTreeNode>): CommandTreeNode =>
  ({type: "argument", parser, ...(children ? {children} : {executable: true})});
const sourcePath = arg("minecraft:nbt_path");
const from = literal({
  entity: literal({source: arg("minecraft:entity", {sourcePath})}), storage: literal({source: arg("minecraft:resource_location", {sourcePath})}),
  block: literal({sourcePos: arg("minecraft:block_pos", {sourcePath})}),
});
const changes = {set: literal({value: literal({value: arg("minecraft:nbt_tag")}), from}), merge: literal({from}), append: literal({value: literal({value: arg("minecraft:nbt_tag")}), from})};
const root: CommandTreeNode = {type: "root", children: {
  summon: literal({entity: arg("minecraft:resource", {pos: arg("minecraft:vec3", {nbt: arg("minecraft:nbt_compound_tag")})})}),
  data: literal({
    merge: literal({
      entity: literal({target: arg("minecraft:entity", {nbt: arg("minecraft:nbt_compound_tag")})}),
      storage: literal({target: arg("minecraft:resource_location", {nbt: arg("minecraft:nbt_compound_tag")})}),
    }),
    modify: literal({
      entity: literal({target: arg("minecraft:entity", {targetPath: arg("minecraft:nbt_path", changes)})}),
      storage: literal({target: arg("minecraft:resource_location", {targetPath: arg("minecraft:nbt_path", changes)})}),
    }),
  }),
  execute: literal({run: {type: "literal"}, as: literal({targets: {type: "argument", parser: "minecraft:entity", redirect: ["execute"]}})}),
  function: literal({name: arg("minecraft:function")}),
}};
const parser = new CommandParser(root, {textFormat: "snbt"});
const line = (source: string) => {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(`${source}: ${parsed.error.message}`);
  return serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: toCommandIR(source, parsed.nodes)});
};
const block = (id: string) => `{block_state:{id:"minecraft:${id}"}}`;

it("decodes only the lines that can show a model (#936)", () => {
  const read = [
    `summon minecraft:block_display ~ ~ ~ ${block("stone")}`,
    `execute run summon minecraft:block_display ~ ~ ~ ${block("dirt")}`,
    `data merge entity @s ${block("cobblestone")}`,
    'data modify entity @s block_state set value {id:"minecraft:oak_planks"}',
  ].map(line);
  const skipped = ["function demo:a", "data merge entity @s {Glowing:1b}", "execute run function demo:b"].map(line);
  const decode = vi.mocked(core.deserializeCommandIR);
  decode.mockClear();
  const collect = (lines: string[]) => collectDisplayModels([], {}, {schemaVersion: 1, packs: [{functions: {"demo:main": lines}, tags: {}}]});
  const result = collect([...skipped, ...read]);
  expect(decode.mock.calls.map(([json]) => json)).toEqual(read);
  expect(result.catalog.find(({kind}) => kind === "block_display")!.models).toHaveLength(4);
  expect(result).toEqual(collect(read));
});

describe("items and blocks that commands copy into displays (#1905)", () => {
  const display = (scale: number, extra: Record<string, NbtTag> = {}) => ({type: "je2be:item_display", displayNbt: core.serializeStorage(core.prepareDisplay("minecraft:item_display", nbt.compound({
    transformation: nbt.compound({translation: nbt.list("float", [0, 0, 0].map(nbt.float)), scale: nbt.list("float", [scale, scale, scale].map(nbt.float))}), ...extra,
  })))});
  const pack = (lines: string[]) => ({schemaVersion: 1 as const, packs: [{functions: {"demo:main": lines}, tags: {}}]});
  const collect = (lines: string[], entities: Parameters<typeof collectDisplayModels>[0] = [display(0.5)], storage: [string, NbtCompound][] = []) => {
    const {catalog, warnings} = collectDisplayModels(entities, {}, pack(lines), undefined, () => storage);
    const found = Object.fromEntries(catalog.map(({kind, models}) => [kind, models.map(([, model]) => "texture" in model ? `${model.texture.split("/").at(-1)} ${model.size[0]}` : "").sort()]));
    return {items: found.item_display!, blocks: found.block_display!, reasons: warnings.map(({reason}) => reason)};
  };
  const show = (from: string) => line(`data modify entity @s item set from ${from}`);
  const macro = (source: string) => {
    const compiled = core.compileMacroTemplate(parser, source, "26.3");
    if (!compiled.ok) throw Error(compiled.reason);
    return serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: compiled.ir});
  };

  it("generates every item that a macro can pick from storage, in the size of the display", () => {
    const result = collect([
      line('data modify storage a:b craft.0 append value {name:{name:"minecraft:apple"},recipe:{0:{id:"minecraft:diamond"},1:{id:"stick"}}}'),
      macro("$execute as @s run data modify entity @s item set from storage a:b craft.$(phase)[$(index)].recipe.0"),
    ]);
    expect(result).toEqual({items: ["diamond 16", "diamond 8", "stick 16", "stick 8"], blocks: [], reasons: []});
  });

  it("follows copies between storages and reads the saved storage, but not other places", () => {
    const saved = parseSnbt('{list:[{id:"minecraft:apple"}],other:{id:"minecraft:diamond"}}') as NbtCompound;
    const lines = ["data modify storage a:b now set from storage a:saved list[0]", 'data modify storage a:b elsewhere set value {id:"minecraft:stick"}'].map(line);
    expect(collect([...lines, show("storage a:b now")], undefined, [["a:saved", saved]])).toEqual({items: ["apple 16", "apple 8"], blocks: [], reasons: []});
  });

  it("ends when a storage is copied into itself", () => {
    expect(collect([line("data modify storage a:b x set from storage a:b x.y"), line('data merge storage a:b {x:{y:{id:"minecraft:apple"}}}'), show("storage a:b x")]).items).toEqual(["apple 16", "apple 8"]);
  });

  it("reads the custom data of saved markers and the items of other displays", () => {
    const marker = {type: "je2be:marker", markerNbt: core.serializeStorage(parseSnbt('{data:{item:{id:"minecraft:apple"}}}') as NbtCompound)};
    expect(collect([show("entity @s data.item")], [display(0.5), marker])).toEqual({items: ["apple 16", "apple 8"], blocks: [], reasons: []});
    const other = display(2, {item: nbt.compound({id: nbt.string("minecraft:stick")})});
    expect(collect([show("entity @s item")], [display(0.5), other])).toEqual({items: ["stick 16", "stick 32", "stick 8"], blocks: [], reasons: []});
  });

  it("reads what is merged into the entity itself", () => {
    const list = line('data modify storage a:b x set value {item:{id:"minecraft:apple"}}');
    expect(collect([list, line("data modify entity @s {} merge from storage a:b x")]).items).toEqual(["apple 16", "apple 8"]);
    expect(collect([line("data modify entity @s {} merge from storage a:b x")])).toEqual({items: [], blocks: [], reasons: []});
  });

  describe("the type of the target (#2139)", () => {
    const sources = ['data modify storage a:b x set value {item:{id:"minecraft:apple"}}', "data modify storage a:b x.item set from entity @s SelectedItem"].map(line);
    const none = {items: [], blocks: [], reasons: []};
    const all = {items: ["apple 16", "apple 8"], blocks: [], reasons: [expect.stringMatching(/^モデルを集められない: .*エンティティの NBT/)]};
    const merge = (target: string) => `data modify entity ${target} {} merge from storage a:b x`;

    it.each(["@e[type=minecraft:item,limit=1]", "@e[type=item,limit=1]", "@s[type=minecraft:item]"])("ignores %s, which is never a display", target => {
      expect(collect([...sources, line(merge(target))])).toEqual(none);
      expect(collect([line(`data modify entity ${target} item set value {id:"minecraft:apple"}`)])).toEqual(none);
      expect(collect([line(`data merge entity ${target} {item:{id:"minecraft:apple"}}`)])).toEqual(none);
    });

    it.each(["@e[type=minecraft:item_display,limit=1]", "@s", "@e[type=!minecraft:item,limit=1]", "@e[type=#a:b,limit=1]", "@e[tag=a,limit=1]"])("keeps %s, which can be a display", target => {
      expect(collect([...sources, line(merge(target))])).toEqual(all);
    });

    it("ignores a type in a macro line only when the line writes it", () => {
      expect(collect([...sources, macro(`$${merge("@e[type=item,tag=$(tag),limit=1]")}`)])).toEqual(none);
      expect(collect([...sources, macro(`$${merge("@e[type=$(type),tag=item,limit=1]")}`)])).toEqual(all);
    });
  });

  it("reads names for blocks and for the ID of an item", () => {
    const list = line('data modify storage a:b x set value ["minecraft:stone","text"]');
    expect(collect([list, line("data modify entity @s block_state set from storage a:b x[0]")])).toEqual({items: [], blocks: ["stone 16"], reasons: []});
    expect(collect([list, line("data modify entity @s item.id set from storage a:b x[0]")])).toEqual({items: ["stone 16", "stone 8"], blocks: [], reasons: []});
  });

  it.each([
    ["an inventory", [show("entity @s SelectedItem")], "エンティティの NBT"],
    ["a container", [show("block 0 0 0 Items[0]")], "ブロックの NBT"],
    ["an inventory through storage", [line("data modify storage a:b x set from entity @s Inventory[0]"), show("storage a:b x")], "エンティティの NBT"],
    ["a name from a macro", [macro('$data modify storage a:b x set value {id:"minecraft:$(name)"}'), show("storage a:b x")], "マクロで決まる値"],
    ["a value from a macro", [macro("$data modify storage a:b x set value $(item)"), show("storage a:b x")], "マクロで決まる値"],
    ["nothing", [show("storage a:b x")], "見つからない"],
    ["a macro without storage", [macro('$data modify entity @s item set value {id:"minecraft:$(name)"}')], "書き込む値がマクロで決まる"],
  ])("reports %s as a source that conversion cannot collect", (_, lines, reason) => {
    const {items, reasons} = collect(lines);
    expect(items).toEqual([]);
    expect(reasons).toEqual([expect.stringMatching(new RegExp(`^モデルを集められない: .*${reason}`))]);
  });

  it("reports collected items without a model, and keeps the written ones of a macro", () => {
    expect(collect([line('data modify storage a:b x set value [{id:"minecraft:shield"},{id:"minecraft:air"},{id:"minecraft:apple"}]'), show("storage a:b x[0]")]))
      .toEqual({items: ["apple 16", "apple 8"], blocks: [], reasons: ["写し元に入り得る minecraft:shield のモデルは生成対象外"]});
    expect(collect([macro('$data modify storage a:b x set value {id:"minecraft:apple",count:$(n)}'), show("storage a:b x")]))
      .toEqual({items: ["apple 16", "apple 8"], blocks: [], reasons: []});
  });

  it("limits the pairs of items and places", () => {
    const names = ["stone", "dirt", "apple", "stick", "diamond"].map(id => `{id:"minecraft:${id}"}`);
    const result = collect([line(`data modify storage a:b x set value [${names.join(",")}]`), show("storage a:b x[0]")], Array.from({length: 1000}, (_, i) => display((i + 1) / 100)));
    expect(result.items.length).toBeLessThanOrEqual(4096 + 5);
    expect(result.reasons).toEqual([expect.stringContaining("4096 を超える")]);
  });
});
