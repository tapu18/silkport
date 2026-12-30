import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, createDataPack, jsonLines, layFloorSource } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";
import { buildMcstructure, nbt } from "@je2be/core";

// #879: which `Variant` of a boat in a structure is which wood, and what scripts see of it.
// JE2BE_BOAT_RECORD=1 rewrites results.bedrock.json.
const resultsFile = new URL("./results.bedrock.json", import.meta.url);
const variants = 13;
const woods = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "bamboo", "cherry", "pale_oak", "poplar"];
const items = woods.flatMap(wood => wood === "bamboo" ? ["bamboo_raft", "bamboo_chest_raft"] : [`${wood}_boat`, `${wood}_chest_boat`]);
const list = (values: number[]) => nbt.list("float", values.map(nbt.float));
const boat = (type: string, variant: number) => buildMcstructure({ size: [1, 1, 1], blocks: [], fillAir: false, entities: [nbt.compound({
  identifier: nbt.string("minecraft:" + type), Pos: list([0.5, 0.5, 0.5]), Rotation: list([0, 0]), Motion: list([0, 0, 0]), Tags: nbt.list("string", []), definitions: nbt.list("string", []),
  UniqueID: { type: "long", value: -4294967296n }, internalComponents: nbt.compound({}), Variant: nbt.int(variant),
})] });
const structures = Object.fromEntries(["boat", "chest_boat"].flatMap(type => Array.from({ length: variants }, (_, i) => [`${type}_${i}`, boat(type, i)])));

const script = `
import { ItemStack, system, world } from "@minecraft/server";
${layFloorSource}
const out = (name, value) => console.warn("BOAT_ROW " + JSON.stringify({name, value}));
const dim = () => world.getDimension("overworld");
const tried = f => { try { return f() ?? null; } catch (e) { return String(e).split("\\n")[0]; } };
const boats = at => dim().getEntities({location: at, maxDistance: 2.9}).filter(e => /boat$/.test(e.typeId));
async function describe(name, at, entity) {
  if (!entity) return out(name, null);
  const seen = {type: entity.typeId, key: tried(() => entity.localizationKey), variant: tried(() => entity.getComponent("minecraft:variant")?.value)};
  await system.waitTicks(20);
  const place = entity.location;
  seen.hurt = tried(() => entity.applyDamage(100));
  await system.waitTicks(3);
  out(name, {...seen, gone: !entity.isValid, drops: dim().getEntities({type: "minecraft:item", location: place, maxDistance: 2.9}).map(e => e.getComponent("minecraft:item").itemStack.typeId).sort()});
}
async function structure(name, x, z) {
  const at = {x, y: -59, z};
  world.structureManager.place("je2be:" + name, dim(), at, {includeBlocks: false});
  await describe("structure " + name, at, boats(at)[0]);
}
async function dispense(item, x, z) {
  const at = {x, y: -59, z}, front = {x: x + 1, y: -59, z};
  dim().setBlockType(front, "minecraft:water");
  dim().runCommand(["setblock", x, -59, z, 'dispenser ["facing_direction"=5]'].join(" "));
  dim().getBlock(at).getComponent("minecraft:inventory").container.setItem(0, new ItemStack("minecraft:" + item));
  await system.waitTicks(2);
  dim().setBlockType({x, y: -58, z}, "minecraft:redstone_block");
  await system.waitTicks(10);
  await describe("item " + item, front, boats(front)[0]);
}
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "probe:boat") return;
  (async () => {
    dim().runCommand("gamerule domobspawning false");
    for (const x of [0, 32]) for (const z of [0, 32]) await layFloor(dim(), "fill " + [x, -60, z, x + 31, -60, z + 31].join(" ") + " stone");
    await system.waitTicks(2);
    const jobs = ${JSON.stringify(Object.keys(structures))}.map((name, i) => structure(name, 4 + 7 * (i % 8), 4 + 7 * Math.floor(i / 8)));
    jobs.push(...${JSON.stringify(items)}.map((item, i) => dispense(item, 4 + 7 * (i % 8), 34 + 8 * Math.floor(i / 8))));
    await Promise.all(jobs);
  })().catch(e => out("error", e + e.stack)).finally(() => console.warn("BOAT_DONE"));
});
`;

it("places a boat of every wood from a structure", async () => {
  const pack = createDataPack(structures);
  try {
    const path = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.modules.push({ type: "script", language: "javascript", entry: "scripts/main.js", uuid: crypto.randomUUID(), version: [0, 1, 0] });
    manifest.dependencies = [{ module_name: "@minecraft/server", version: SCRIPT_API_VERSION }];
    writeFileSync(path, JSON.stringify(manifest));
    mkdirSync(join(pack, "scripts"));
    writeFileSync(join(pack, "scripts/main.js"), script);
    const bds = await BedrockServer.start({ behaviorPacks: [pack], tickingArea: [0, 0, 63, 63] });
    try {
      bds.console("scriptevent probe:boat x");
      await bds.waitForLog(line => line.includes("BOAT_DONE"), 60_000, "probe");
    } finally { await bds.stop(); }
    const rows = Object.fromEntries(jsonLines<{ name: string; value: unknown }>(bds.log, "BOAT_ROW").map(({ name, value }) => [name, value]).sort());
    if (process.env.JE2BE_BOAT_RECORD) writeFileSync(resultsFile, "{\n" + Object.entries(rows).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n") + "\n}\n");
    expect(rows).toEqual(JSON.parse(readFileSync(resultsFile, "utf8")));
  } finally { rmSync(pack, { recursive: true, force: true }); }
}, 120_000);
