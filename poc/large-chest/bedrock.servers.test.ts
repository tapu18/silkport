// #956: which half of a large chest has the slots 0-26. A copy of one half, placed alone in the same tick, tells it.
// Beta APIs stay off. JE2BE_LARGE_CHEST_RESULTS=1 rewrites results.bedrock.json.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, createDataPack } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";

const resultsFile = new URL("./results.bedrock.json", import.meta.url);
const script = `
import { ItemStack, system, world } from "@minecraft/server";
const dim = () => world.getDimension("overworld");
const Y = -50, SPOT = {x: 30, y: 100, z: 30};
const sides = {north: [1, 0], south: [1, 0], east: [0, 1], west: [0, 1]};
const cases = ["chest", "trapped_chest", "waxed_copper_chest"].flatMap((type, t) => Object.entries(sides).flatMap(([facing, by], f) =>
 [0, 1].map(first => ({name: type + " " + facing + " " + (first ? "far" : "near") + " first", type, facing, by, first, at: [f * 4, Y + t * 3, first * 4]}))));
const box = at => dim().getBlock(at)?.getComponent("minecraft:inventory")?.container;
const halves = ({at: [x, y, z], by}) => [{x, y, z}, {x: x + by[0], y, z: z + by[1]}];
const list = c => { const r = []; for (let i = 0; i < (c?.size ?? 0); i++) { const s = c.getItem(i); if (s) r.push(i + " " + s.typeId.slice(10) + " " + s.amount); } return r; };
const clear = places => { for (const at of places) { box(at)?.clearAll(); dim().setBlockType(at, "minecraft:air"); } };
const print = ({x, y, z}) => x + " " + y + " " + z;
/** A structure of one half, and a clone of it. */
function alone(at) {
 const s = world.structureManager.createFromWorld("probe:half", dim(), at, at, {includeEntities: false});
 const saved = s.getBlockPermutation({x: 0, y: 0, z: 0})?.type.id;
 world.structureManager.delete("probe:half");
 const cloned = dim().runCommand("clone " + print(at) + " " + print(at) + " " + print(SPOT)).successCount;
 clear([SPOT]);
 return saved + " " + cloned;
}
/** What each half holds in a copy of both by a structure, seen in the same tick. */
function byStructure(c) {
 const places = halves(c), copies = halves({at: [SPOT.x, SPOT.y, SPOT.z], by: c.by});
 const s = world.structureManager.createFromWorld("probe:both", dim(), ...places, {includeEntities: false});
 try { world.structureManager.place(s, dim(), SPOT); return copies.map(at => [box(at)?.size, ...list(box(at))].join(", ")); }
 finally { clear(copies); world.structureManager.delete("probe:both"); }
}
/** The way of the runtime: clone both, mark slot 5 of the emptied copy, and put a structure of the copy over it. */
function byCopy(c, other = 0) {
 const [near, far] = halves({...c, at: [c.at[0] + c.by[0] * other, c.at[1], c.at[2] + c.by[1] * other]}), copies = halves({at: [SPOT.x, SPOT.y, SPOT.z], by: c.by});
 try {
  const cloned = dim().runCommand("clone " + print(near) + " " + print(far) + " " + print(SPOT)).successCount, copy = box(copies[0]);
  if (copy?.size !== 54) return cloned + " blocks";
  const same = JSON.stringify(list(copy)) === JSON.stringify(list(box(near)));
  copy.clearAll(); copy.setItem(5, new ItemStack("minecraft:stick", 7));
  const s = world.structureManager.createFromWorld("probe:both", dim(), ...copies, {includeEntities: false});
  world.structureManager.place(s, dim(), SPOT);
  return [same, ...copies.map(at => box(at)?.size + (box(at)?.getItem(5) ? " marked" : ""))].join(", ");
 } finally { clear(copies); world.structureManager.delete("probe:both"); }
}
function look(c) {
 const [near, far] = halves(c), large = box(near), before = list(large);
 if (large?.size !== 54) return {size: large?.size};
 const copy = byCopy(c);
 // The mark goes into the first 27 slots and is gone again before the tick ends.
 large.setItem(5, new ItemStack("minecraft:stick", 7));
 const structure = byStructure(c);
 large.setItem(5);
 return {size: 54, same: JSON.stringify(list(box(far))) === JSON.stringify(before), structure, copy, alone: [near, far].map(alone), kept: JSON.stringify(list(large)) === JSON.stringify(before)};
}
const all = () => Object.fromEntries(cases.map(c => [c.name, look(c)]));
const drops = () => dim().getEntities({type: "minecraft:item"}).length;
async function build() {
 const r = {};
 for (const c of cases) {
  const places = halves(c);
  for (const i of c.first ? [1, 0] : [0, 1]) dim().runCommand("setblock " + Object.values(places[i]).join(" ") + " " + c.type + ' ["minecraft:cardinal_direction"="' + c.facing + '"]');
 }
 r.now = all();
 await system.waitTicks(20);
 // Apples in slot 1, bread in slot 28.
 for (const c of cases) { const b = box(halves(c)[0]); b?.setItem(1, new ItemStack("minecraft:apple", 3)); b?.setItem(28, new ItemStack("minecraft:bread", 4)); }
 r.later = all();
 // Two large chests in a row: the middle two blocks belong to different ones. Two kinds of copper chests join too.
 const row = {at: [20, -40, 2], by: [1, 0]};
 for (const x of [20, 21, 22, 23]) dim().runCommand("setblock " + x + " -40 2 chest");
 dim().runCommand("setblock 20 -40 6 waxed_copper_chest"); dim().runCommand("setblock 21 -40 6 waxed_oxidized_copper_chest");
 await system.waitTicks(5);
 r.row = [0, 1, 2].map(i => byCopy(row, i));
 const copper = {at: [20, -40, 6], by: [1, 0]};
 r.copper = [box(halves(copper)[0]).size, byCopy(copper)];
 // One half is replaced: what the other one keeps, by the way of the write.
 const ways = {
  setblockAir: at => dim().runCommand("setblock " + print(at) + " air"), typeAir: at => dim().setBlockType(at, "minecraft:air"),
  setblockStone: at => dim().runCommand("setblock " + print(at) + " stone"), destroy: at => dim().runCommand("setblock " + print(at) + " air destroy"),
  setblockBarrel: at => dim().runCommand("setblock " + print(at) + " barrel"), fillAir: at => dim().runCommand("fill " + print(at) + " " + print(at) + " air"),
 };
 r.replaced = {};
 let z = 0;
 for (const [name, write] of Object.entries(ways)) for (const gone of [0, 1]) {
  const [first, second] = halves({at: [26, -40, z++ * 2], by: [1, 0]}), rest = [first, second][1 - gone], lost = [first, second][gone];
  for (const at of [first, second]) { dim().runCommand("setblock " + print(at) + " chest"); await system.waitTicks(1); }
  box(first).setItem(1, new ItemStack("minecraft:apple", 3)); box(first).setItem(28, new ItemStack("minecraft:bread", 4));
  await system.waitTicks(2);
  const seen = [];
  const note = () => seen.push([box(rest)?.size, ...list(box(rest))].join(", "));
  write(lost); note(); await system.waitTicks(1); note();
  dim().runCommand("setblock " + print(lost) + " chest"); note(); await system.waitTicks(1); note();
  r.replaced[name + " " + (gone ? "second" : "first")] = seen;
 }
 await system.waitTicks(1);
 for (const e of dim().getEntities({type: "minecraft:item"})) { r.fell = [...r.fell ?? [], e.getComponent("minecraft:item").itemStack.typeId.slice(10)].sort(); e.remove(); }
 const c = cases[0], start = Date.now();
 for (let i = 0; i < 200; i++) byCopy(c);
 console.warn("CHEST_TIME " + (Date.now() - start) / 200 + " ms a copy");
 await system.waitTicks(5);
 r.drops = drops();
 return r;
}
system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
 if (id !== "probe:run") return;
 try { console.warn("CHEST_RESULT " + JSON.stringify(message === "build" ? await build() : {...all(), drops: drops()})); } catch (e) { console.warn("CHEST_ERROR " + e + e.stack); }
});
`;

it("tells the half of a large chest from a copy of it, before and after a restart", async () => {
  const pack = createDataPack({});
  const manifestPath = join(pack, "manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.modules.push({type: "script", language: "javascript", entry: "scripts/main.js", uuid: crypto.randomUUID(), version: [0, 1, 0]});
  manifest.dependencies = [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}];
  writeFileSync(manifestPath, JSON.stringify(manifest));
  mkdirSync(join(pack, "scripts"), {recursive: true});
  writeFileSync(join(pack, "scripts/main.js"), script);
  const result: Record<string, unknown> = {};
  try {
    let bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 31, 31]});
    try {
      for (const op of ["build", "restarted"]) {
        if (op === "restarted") bds = await bds.restart();
        bds.console(`scriptevent probe:run ${op}`);
        const line = () => bds.log.find(l => /CHEST_(RESULT|ERROR)/.test(l));
        await bds.waitForLog(() => !!line(), 60_000, op);
        expect(line()).not.toContain("CHEST_ERROR");
        console.log(bds.log.filter(l => l.includes("CHEST_TIME")).join("\n"));
        result[op] = JSON.parse(line()!.split("CHEST_RESULT ")[1]!);
      }
    } finally { await bds.stop(); }
  } finally { rmSync(pack, {recursive: true, force: true}); }
  if (process.env.JE2BE_LARGE_CHEST_RESULTS) writeFileSync(resultsFile, JSON.stringify(result, null, 1) + "\n");
  expect(result).toEqual(JSON.parse(readFileSync(resultsFile, "utf8")));
}, 300_000);
