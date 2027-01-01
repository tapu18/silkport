// #1171: what BDS keeps of beds, banners, pots, heads, large chests and waterlogged blocks in a `.mcstructure` with each rotation
// and mirror. Beta APIs stay off. JE2BE_LOOKS_RESULTS=1 rewrites results.bedrock.json.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, createDataPack, paths } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";
import { blockStateNbt, buildMcstructure, nbt, nbtToPlain, readNbt, type NbtCompound, type StructureSpec } from "@je2be/core";
import { readSavedStructure } from "../../packages/bridge/src/saved-structure.ts";

const resultsFile = new URL("./results.bedrock.json", import.meta.url);
const stack = (name: string, slot: number) => nbt.compound({Slot: nbt.byte(slot), Name: nbt.string(name), Count: nbt.byte(1), Damage: nbt.short(0), WasPickedUp: nbt.byte(0)});
const chest = (item: string | undefined, extra: Record<string, NbtCompound["value"] extends Map<string, infer T> ? T : never> = {}) =>
  nbt.compound({id: nbt.string("Chest"), ...(item && {Items: nbt.list("compound", [stack(item, 2)])}), ...extra});
const pair = (x: number, z: number, lead: boolean) => ({pairx: nbt.int(x), pairz: nbt.int(z), pairlead: nbt.byte(Number(lead))});
const north = {"minecraft:cardinal_direction": "north"}, loot = {LootTable: nbt.string("loot_tables/chests/simple_dungeon.json"), LootTableSeed: nbt.int(0)};
const SIZE = [7, 2, 7] as const;
/** The chests: side by side without `pair…`, without any block entity, with `pair…`, with the other lead, and with a loot table in one half. */
const room: StructureSpec = {size: [...SIZE], fillAir: false, blocks: [
  ...Array.from({length: SIZE[0] * SIZE[2]}, (_, i) => ({pos: [i % SIZE[0], 0, Math.floor(i / SIZE[0])] as [number, number, number], name: "minecraft:dirt", states: {}})),
  {pos: [0, 1, 0], name: "minecraft:bed", states: {direction: 0, head_piece_bit: false, occupied_bit: false}, blockEntity: nbt.compound({id: nbt.string("Bed"), color: nbt.byte(14)})},
  {pos: [0, 1, 1], name: "minecraft:bed", states: {direction: 0, head_piece_bit: true, occupied_bit: false}, blockEntity: nbt.compound({id: nbt.string("Bed"), color: nbt.byte(14)})},
  {pos: [2, 1, 0], name: "minecraft:standing_banner", states: {ground_sign_direction: 4}, blockEntity: nbt.compound({id: nbt.string("Banner"), Base: nbt.int(4), Type: nbt.int(0),
    Patterns: nbt.list("compound", [nbt.compound({Color: nbt.int(1), Pattern: nbt.string("cr")})])})},
  {pos: [4, 1, 0], name: "minecraft:decorated_pot", states: {direction: 1}, blockEntity: nbt.compound({id: nbt.string("DecoratedPot"),
    sherds: nbt.list("string", ["minecraft:brick", "minecraft:angler_pottery_sherd", "minecraft:archer_pottery_sherd", "minecraft:arms_up_pottery_sherd"].map(nbt.string))})},
  {pos: [6, 1, 0], name: "minecraft:skeleton_skull", states: {facing_direction: 1}, blockEntity: nbt.compound({id: nbt.string("Skull"), Rotation: nbt.float(67.5), SkullType: nbt.byte(0)})},
  // Walls keep the water in.
  ...([[3, 2], [6, 2], [4, 1], [5, 1], [4, 3], [5, 3]] as const).map(([x, z]) => ({pos: [x, 1, z] as [number, number, number], name: "minecraft:dirt", states: {}})),
  {pos: [5, 1, 2], name: "minecraft:oak_stairs", states: {weirdo_direction: 0, upside_down_bit: false}, waterlogged: true},
  {pos: [4, 1, 2], name: "minecraft:seagrass", states: {sea_grass_type: "default"}, waterlogged: true},
  {pos: [6, 1, 4], name: "minecraft:red_shulker_box", states: {}, blockEntity: nbt.compound({id: nbt.string("ShulkerBox"), facing: nbt.byte(5)})},
  {pos: [6, 1, 6], name: "minecraft:flower_pot", states: {update_bit: false}, blockEntity: nbt.compound({id: nbt.string("FlowerPot"), PlantBlock: blockStateNbt("minecraft:cactus", {age: 0})})},
  // The script writes the text. Only the saved data can make it glow.
  {pos: [2, 1, 2], name: "minecraft:standing_sign", states: {ground_sign_direction: 0}, blockEntity: nbt.compound({id: nbt.string("Sign"), FrontText: nbt.compound({IgnoreLighting: nbt.byte(1)})})},
  {pos: [0, 1, 4], name: "minecraft:chest", states: north, blockEntity: chest("minecraft:apple")}, {pos: [1, 1, 4], name: "minecraft:chest", states: north, blockEntity: chest("minecraft:bread")},
  {pos: [3, 1, 4], name: "minecraft:chest", states: north, blockEntity: chest("minecraft:apple", pair(4, 4, true))}, {pos: [4, 1, 4], name: "minecraft:chest", states: north, blockEntity: chest("minecraft:bread", pair(3, 4, false))},
  {pos: [0, 1, 6], name: "minecraft:chest", states: north, blockEntity: chest("minecraft:apple", pair(1, 6, false))}, {pos: [1, 1, 6], name: "minecraft:chest", states: north, blockEntity: chest("minecraft:bread", pair(0, 6, true))},
  // Without any block entity.
  {pos: [0, 1, 5], name: "minecraft:chest", states: north}, {pos: [1, 1, 5], name: "minecraft:chest", states: north},
  {pos: [3, 1, 6], name: "minecraft:chest", states: north, blockEntity: chest(undefined, loot)}, {pos: [4, 1, 6], name: "minecraft:chest", states: north, blockEntity: chest("minecraft:bread")},
]};
const rotations = ["0_degrees", "90_degrees", "180_degrees", "270_degrees"], mirrors = ["none", "x", "z"];
const cases = rotations.flatMap((rotation, i) => mirrors.map((mirror, j) => ({rotation, mirror, at: [i * 8, -58, j * 8]})));

const script = `
import { system, world } from "@minecraft/server";
const dim = () => world.getDimension("overworld");
const run = c => { try { return dim().runCommand(c).successCount; } catch (e) { return "error: " + String(e).split("\\n")[0]; } };
const cases = ${JSON.stringify(cases)};
/** The size of every chest and the slots of its items. */
function chests([x, y, z]) {
 const found = {};
 for (let i = 0; i < 49; i++) {
  const at = [i % 7, 1, Math.floor(i / 7)], block = dim().getBlock({x: x + at[0], y: y + 1, z: z + at[2]});
  const box = block?.typeId === "minecraft:chest" && block.getComponent("minecraft:inventory")?.container;
  if (!box) continue;
  const items = [];
  for (let slot = 0; slot < box.size; slot++) { const item = box.getItem(slot); if (item && /apple|bread/.test(item.typeId)) items.push(slot + " " + item.typeId); }
  found[at[0] + " " + at[2]] = [box.size, ...items];
 }
 return found;
}
async function probe() {
 const r = {loads: [], now: {}, later: {}};
 for (const {rotation, mirror, at} of cases) {
  r.loads.push(run("structure load je2be:room " + at.join(" ") + " " + rotation + " " + mirror));
  r.now[rotation + " " + mirror] = chests(at);
  for (let i = 0; i < 49; i++) dim().getBlock({x: at[0] + i % 7, y: at[1] + 1, z: at[2] + Math.floor(i / 7)})?.getComponent("minecraft:sign")?.setText("text");
 }
 await system.waitTicks(20);
 for (const {rotation, mirror, at} of cases) r.later[rotation + " " + mirror] = chests(at);
 // The same room again, over chests that are joined.
 const again = [0, -58, 24];
 run("structure load je2be:room " + again.join(" "));
 await system.waitTicks(20);
 run("structure load je2be:room " + again.join(" "));
 r.again = [chests(again)];
 await system.waitTicks(20);
 r.again.push(chests(again));
 return r;
}
/** What the blocks of the unrotated room drop: the names tell the colors. The loot of a chest that was loaded again is far away. */
function drops() {
 for (const at of ["0 -57 1", "2 -57 0", "6 -57 0"]) run("setblock " + at + " air destroy");
 return dim().getEntities({type: "minecraft:item", location: {x: 3, y: -57, z: 1}, maxDistance: 8}).map(e => e.getComponent("minecraft:item").itemStack.localizationKey).sort();
}
system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
 if (id !== "probe:run") return;
 try { console.warn("LOOKS_RESULT " + JSON.stringify(await (message === "drops" ? drops() : probe()))); } catch (e) { console.warn("LOOKS_ERROR " + e + e.stack); }
});
`;

/** The second layer and the block entities of a saved room, without dirt. */
function savedBlocks(db: string, name: string): Record<string, unknown> {
  const {size, structure} = nbtToPlain(readNbt(readSavedStructure(db, name), "bedrock").tag) as any;
  const {block_palette: palette, block_position_data: data} = structure.palette.default, found: Record<string, unknown> = {};
  (structure.block_indices[0] as number[]).forEach((index, i) => {
    if (index < 0 || /:(?:air|dirt|grass_block)$/.test(palette[index].name)) return;
    const wet = palette[structure.block_indices[1][i]]?.name, {id, x: _x, y: _y, z: _z, isMovable: _m, Findable: _f, ...be} = data[i]?.block_entity_data ?? {};
    if (be.Items) be.Items = be.Items.map((item: {Slot: number; Name: string}) => `${item.Slot} ${item.Name}`);
    found[`${Math.floor(i / (size[1] * size[2])) } ${i % size[2]} ${palette[index].name.slice(10)}`] = {...palette[index].states, ...(wet && {wet}), ...be};
  });
  return found;
}

it("keeps colors, patterns, heads, chest pairs and water of a structure through rotations and mirrors", async () => {
  const pack = createDataPack({room: buildMcstructure(room)});
  const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.modules.push({type: "script", language: "javascript", entry: "scripts/main.js", uuid: crypto.randomUUID(), version: [0, 1, 0]});
  manifest.dependencies = [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}];
  writeFileSync(manifestPath, JSON.stringify(manifest));
  mkdirSync(join(pack, "scripts"));
  writeFileSync(join(pack, "scripts/main.js"), script);
  let probed: Record<string, unknown>, drops: unknown;
  try {
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 31, 31]});
    try {
      const ask = async (op: string, nth: number) => {
        bds.console(`scriptevent probe:run ${op}`);
        const lines = () => bds.log.filter(l => /LOOKS_(RESULT|ERROR)/.test(l));
        await bds.waitForLog(() => lines().length > nth, 60_000, op);
        expect(lines()[nth]).not.toContain("LOOKS_ERROR");
        return JSON.parse(lines()[nth]!.split("LOOKS_RESULT ")[1]!);
      };
      probed = await ask("rooms", 0);
      for (const {rotation, mirror, at} of cases) {
        expect((await bds.exec(`structure save je2be:${rotation}_${mirror} ${at.join(" ")} ${at[0]! + 6} ${at[1]! + 1} ${at[2]! + 6} false disk true`)).result?.successCount).toBe(1);
      }
      drops = await ask("drops", 1);
    } finally { await bds.stop(); }
  } finally { rmSync(pack, {recursive: true, force: true}); }
  const db = join(paths.bedrockServer, "worlds/je2be-test/db");
  const placed = Object.fromEntries(cases.map(({rotation, mirror}) => [`${rotation} ${mirror}`, savedBlocks(db, `je2be:${rotation}_${mirror}`)]));
  const result = {...probed!, drops, placed};
  if (process.env.JE2BE_LOOKS_RESULTS) writeFileSync(resultsFile, JSON.stringify(result, null, 1).replace(/\[\n\s+([^[\]{}]*?)\n\s+\]/g, (_, body: string) => `[${body.replace(/\n\s+/g, " ")}]`) + "\n");
  expect(result).toEqual(JSON.parse(readFileSync(resultsFile, "utf8")));
}, 300_000);
