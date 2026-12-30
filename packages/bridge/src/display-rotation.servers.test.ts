import { afterAll, beforeAll, expect, it } from "vitest";
import { child, nbt, nbtToPlain, parseSnbt, prepareDisplay, type NbtTag } from "@je2be/core";
import { JavaWorld } from "@je2be/converter";
import { JavaServer } from "./java.ts";

// Which step of Java 26.3 changes a rotation (#863). The 45 and 30 degree values alternate between two
// floats on each normalization, so an extra normalization in any step shows up as a different value.
const rotations: Record<string, string> = {
  quarter: "[0f,0.70710677f,0f,0.70710677f]",
  eighth: "[0f,0.38268343f,0f,0.9238795f]",
  twelfth: "[0.25881904f,0f,0f,0.9659258f]",
  negative: "[0f,0f,-0.38268343f,0.9238795f]",
  half: "[0f,1f,0f,0f]",
  unnormalized: "[0.1f,0.2f,0.3f,0.4f]",
};
const alternating = ["eighth", "twelfth", "negative"];

/** The rotation the converter and the runtime hold after one load of `rotation`. */
const loaded = (rotation: NbtTag): NbtTag => {
  const display = prepareDisplay("minecraft:block_display", nbt.compound({transformation: nbt.compound({left_rotation: rotation})}));
  return child(child(display, "transformation")!, "left_rotation")!;
};
const each = (read: (name: string) => NbtTag) => Object.fromEntries(Object.keys(rotations).map(name => [name, read(name)]));

let java: JavaServer | undefined;
beforeAll(async () => { java = await JavaServer.start(); }, 240_000);
afterAll(async () => { await java?.stop(); });

it("Java normalizes a display rotation on load and on data writes, not on reads or saves", async () => {
  const get = async () => {
    const values: Record<string, NbtTag> = {};
    for (const name of Object.keys(rotations)) {
      const answer = await java!.exec(`data get entity @e[tag=${name},limit=1] transformation.left_rotation`);
      const list = /has the following entity data: (\[.*\])/.exec(answer);
      if (!list) throw Error(answer);
      values[name] = parseSnbt(list[1]!);
    }
    return values;
  };
  const saved = async () => {
    await java!.dump({});
    const values: Record<string, NbtTag> = {};
    for (const entity of new JavaWorld(java!.worldDirectory).entities("minecraft:overworld")) {
      const tags = child(entity, "Tags");
      const name = tags?.type === "list" ? String(tags.value[0]?.value) : "";
      if (name in rotations) values[name] = child(child(entity, "transformation")!, "left_rotation")!;
    }
    return values;
  };

  await java!.exec("tick freeze");
  for (const [name, rotation] of Object.entries(rotations)) {
    expect(await java!.exec(`summon block_display 8 -50 8 {Tags:["${name}"],block_state:{id:"minecraft:oak_slab",properties:{type:"top",waterlogged:"false"}},transformation:{translation:[0.25f,0.5f,0f],scale:[1f,2f,1f],left_rotation:${rotation},right_rotation:[0f,0f,0f,1f]}}`)).toContain("Summoned");
  }
  const summoned = each(name => loaded(parseSnbt(rotations[name]!)));
  expect(nbtToPlain(summoned.quarter!)).toEqual([0, 0.7071068286895752, 0, 0.7071068286895752]);
  expect(await get(), "summon").toEqual(summoned);
  expect(await get(), "read again").toEqual(summoned);
  expect(await saved(), "saved file").toEqual(summoned);
  expect(await get(), "after the save").toEqual(summoned);

  const reloaded = each(name => loaded(summoned[name]!));
  for (const name of Object.keys(rotations)) {
    if (alternating.includes(name)) expect(reloaded[name], name).not.toEqual(summoned[name]);
  }
  java = await java!.restart();
  await java.exec("tick freeze");
  expect(await get(), "loaded from the saved file").toEqual(reloaded);
  expect(await saved(), "saved file after the load").toEqual(reloaded);

  // Writing another field loads the whole entity again.
  for (const name of Object.keys(rotations)) await java.exec(`data modify entity @e[tag=${name},limit=1] view_range set value 2f`);
  expect(await get(), "write of another field").toEqual(each(name => loaded(reloaded[name]!)));
});
