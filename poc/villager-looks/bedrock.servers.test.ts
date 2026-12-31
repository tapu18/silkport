import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, createDataPack, jsonLines, layFloorSource } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";
import { buildMcstructure, nbt } from "@je2be/core";

// #1936: how a script gets a villager with a chosen profession, nitwits included, and chosen clothes.
// JE2BE_VILLAGER_RECORD=1 rewrites results.bedrock.json.
const resultsFile = new URL("./results.bedrock.json", import.meta.url);
/** The component groups of the vanilla `villager_v2` in the order of `mark_variant`. Plains has none. */
const clothes = ["plains", "desert", "jungle", "savanna", "snow", "swamp", "taiga"];
const professions = ["armorer", "butcher", "cartographer", "cleric", "farmer", "fisherman", "fletcher", "leatherworker", "librarian", "mason", "sheperd", "toolsmith", "unskilled", "weaponsmith"];
const floats = (values: number[]) => nbt.list("float", values.map(nbt.float));
/** Bedrock reads the three numbers from their own keys, not from the groups. */
const villager = (groups: string[], variant = 0, mark = 0) => buildMcstructure({ size: [1, 1, 1], blocks: [], fillAir: false, entities: [nbt.compound({
  identifier: nbt.string("minecraft:villager_v2"), Pos: floats([0.5, 0, 0.5]), Rotation: floats([0, 0]), Motion: floats([0, 0, 0]), Tags: nbt.list("string", []),
  definitions: nbt.list("string", ["minecraft:villager_v2", ...groups].map(name => nbt.string("+" + name))),
  UniqueID: { type: "long", value: -4294967296n }, internalComponents: nbt.compound({}),
  ...(groups.length && { Variant: nbt.int(variant), MarkVariant: nbt.int(mark), SkinID: nbt.int(0) }),
})] });
const dressed = (type: string) => type === "plains" ? [] : [`${type}_villager`];
const adult = ["villager_skin_0", "adult", "make_and_receive_love", "behavior_peasant"];
const structures = {
  bare: villager([]),
  ...Object.fromEntries(clothes.flatMap((type, mark) => [
    [`nitwit_${type}`, villager([...adult, "nitwit", "jobless_schedule", ...dressed(type)], 14, mark)],
    [`unskilled_${type}`, villager([...adult, "unskilled", "basic_schedule", ...dressed(type)], 0, mark)],
  ])),
};

const script = `
import { system, world } from "@minecraft/server";
${layFloorSource}
const out = (name, value) => console.warn("VILLAGER_ROW " + JSON.stringify({name, value}));
const dim = () => world.getDimension("overworld");
const look = e => ({family: e.getComponent("minecraft:type_family")?.getTypeFamilies().filter(f => !["villager", "mob", "peasant"].includes(f)).join() ?? null,
  ...Object.fromEntries(["variant", "mark_variant", "skin_id"].map(name => [name, e.getComponent("minecraft:" + name)?.value ?? null])), baby: !!e.getComponent("minecraft:is_baby")});
const place = (structure, at) => {
  const before = new Set(dim().getEntities().map(e => e.id));
  world.structureManager.place("je2be:" + structure, dim(), at, {includeBlocks: false});
  return dim().getEntities().filter(e => !before.has(e.id) && e.typeId === "minecraft:villager_v2");
};
const spawn = (at, spawnEvent) => dim().spawnEntity("minecraft:villager_v2", at, spawnEvent && {spawnEvent});
async function probe() {
  dim().runCommand("gamerule domobspawning false");
  dim().runCommand("difficulty peaceful");
  for (const x of [0, 32]) for (const z of [0, 32]) await layFloor(dim(), "fill " + [x, -60, z, x + 31, -60, z + 31].join(" ") + " stone");
  await system.waitTicks(2);
  const cell = i => ({x: 2 + 4 * (i % 15), y: -59, z: 2 + 4 * Math.floor(i / 15)});
  const kept = [];
  let n = 0;
  for (const name of ${JSON.stringify(Object.keys(structures))}) {
    const found = place(name, cell(n++)), entity = found[0];
    if (!entity) { out("structure " + name, null); continue; }
    entity.addTag("keep:structure " + name);
    kept.push(["structure " + name, entity, {count: found.length, now: look(entity)}]);
  }
  // The profession event after a structure must leave the clothes alone.
  for (const profession of ${JSON.stringify(professions)}) {
    for (const how of ["structure", "spawn"]) {
      const entity = how === "structure" ? place("unskilled_desert", cell(n++))[0] : spawn(cell(n++));
      const name = how + " then become_" + profession;
      entity.addTag("keep:" + name);
      entity.triggerEvent("minecraft:become_" + profession);
      kept.push([name, entity, {}]);
    }
  }
  for (const [, entity] of kept) entity.getComponent("minecraft:movement").setCurrentValue(0);
  await system.waitTicks(2);
  for (const row of kept) row[2].next = look(row[1]);
  await system.waitTicks(200);
  for (const [name, entity, row] of kept) out(name, {...row, later: entity.isValid ? look(entity) : null});
  // How often the vanilla spawn events make a nitwit, and whether that shows at once.
  for (const event of [undefined, "minecraft:entity_spawned", "minecraft:spawn_from_village", "minecraft:ageable_grow_up"]) {
    const all = Array.from({length: 400}, () => spawn({x: 60, y: -59, z: 60}, event)), now = all.map(look);
    await system.waitTicks(1);
    const next = all.map(look);
    out("spawn " + event, {nitwits: now.filter(v => v.variant === 14 && v.family === "nitwit").length, babies: now.filter(v => v.baby).length, changed: now.filter((v, i) => JSON.stringify(v) !== JSON.stringify(next[i])).length});
    all.forEach(e => e.remove());
    await system.waitTicks(1);
  }
}
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id === "probe:villager") probe().catch(e => out("error", e + e.stack)).finally(() => console.warn("VILLAGER_DONE"));
  if (id === "probe:again") {
    const all = dim().getEntities({type: "minecraft:villager_v2"});
    if (all.length < ${Object.keys(structures).length + 2 * professions.length}) return void console.warn("VILLAGER_AGAIN " + all.length);
    for (const entity of all) out("restart " + entity.getTags().find(t => t.startsWith("keep:"))?.slice(5), look(entity));
    console.warn("VILLAGER_RESTARTED");
  }
});
`;

type Look = { family: string; variant: number; mark_variant: number; skin_id: number | null; baby: boolean };
it("gives a villager a profession and clothes", async () => {
  const pack = createDataPack(structures);
  try {
    const path = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.modules.push({ type: "script", language: "javascript", entry: "scripts/main.js", uuid: crypto.randomUUID(), version: [0, 1, 0] });
    manifest.dependencies = [{ module_name: "@minecraft/server", version: SCRIPT_API_VERSION }];
    writeFileSync(path, JSON.stringify(manifest));
    mkdirSync(join(pack, "scripts"));
    writeFileSync(join(pack, "scripts/main.js"), script);
    let bds = await BedrockServer.start({ behaviorPacks: [pack], tickingArea: [0, 0, 63, 63] });
    const lines: string[] = [];
    try {
      bds.console("scriptevent probe:villager x");
      await bds.waitForLog(line => line.includes("VILLAGER_DONE"), 60_000, "probe");
      lines.push(...bds.log);
      bds = await bds.restart();
      await expect.poll(() => { bds.console("scriptevent probe:again x"); return bds.log.some(line => line.includes("VILLAGER_RESTARTED")); }, { timeout: 20_000, interval: 500 }).toBe(true);
      lines.push(...bds.log);
    } finally { await bds.stop(); }
    const rows = Object.fromEntries(jsonLines<{ name: string; value: any }>(lines, "VILLAGER_ROW").map(({ name, value }) => [name, value]).sort());
    if (process.env.JE2BE_VILLAGER_RECORD) writeFileSync(resultsFile, "{\n" + Object.entries(rows).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n") + "\n}\n");
    expect(rows.error).toBeUndefined();
    for (const [index, type] of clothes.entries()) for (const [family, variant] of [["nitwit", 14], ["unskilled", 0]] as const) {
      const name = `structure ${family}_${type}`, want: Look = { family, variant, mark_variant: index, skin_id: 0, baby: false };
      expect(rows[name], name).toEqual({ count: 1, now: want, next: want, later: want });
      expect(rows[`restart ${name}`], name).toEqual(want);
    }
    for (const profession of professions) {
      const name = `structure then become_${profession}`, family = { mason: "stone_mason", sheperd: "shepherd" }[profession] ?? profession;
      expect(rows[name].later, name).toMatchObject({ family: expect.stringContaining(family), mark_variant: 1, skin_id: 0, baby: false });
      expect(rows[`restart ${name}`], name).toEqual(rows[name].later);
      expect(rows[`spawn then become_${profession}`].later.family).toContain(family);
    }
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 180_000);
