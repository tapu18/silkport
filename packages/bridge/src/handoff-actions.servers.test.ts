import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { repoRoot } from "./paths.ts";
import { javaButton } from "./playtest.ts";
import type { ActionResult } from "./probe-contract.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { javaAction } from "./scenario/run.ts";
import type { ScenarioDatapack, Vec3 } from "./scenario/types.ts";

interface World { name: string; ok: boolean; bedrockActions?: { player: { actions: (ActionResult & { slowTicks: number; stopReason?: string })[] } } }

/**
 * A made-up world that runs well until someone presses a button, whose function needs far more time than a tick may
 * take (#1520): `handoff:worlds` passes it without operations, and not with them. The first button also solves the
 * world's riddle, gives a tool and places a block, which the later operations judge, hold and break (#1595).
 */
it("handoff:worlds finds the button that stops the runtime only with the world's operations", async () => {
  await setupJavaGrammar(javaGrammarSources().find((source) => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-handoff-actions-"));
  try {
    const good: Vec3 = [4, -59, 4], bad: Vec3 = [8, -59, 4];
    const datapack: ScenarioDatapack = { functions: {
      "demo:good": ["scoreboard players add pressed demo 1", "data modify storage demo: solved set value 2b", "setblock 6 -60 10 stone", "give @a iron_pickaxe"],
      "demo:bad": Array.from({ length: 150 }, () => "function demo:fills"),
      "demo:fills": Array.from({ length: 300 }, (_, i) => `fill 0 -40 0 31 -33 31 minecraft:${i % 2 ? "stone" : "dirt"}`),
    } };
    const java = await startScenarioJava(datapack);
    try {
      await java.exec("tick freeze");
      const log: string[] = [];
      for (const run of ["forceload add 0 0 31 31", "scoreboard objectives add demo dummy", "setworldspawn 6 -60 8"]) await javaAction(java, { run }, log);
      await loadScenarioDatapack(java, datapack, log);
      await javaAction(java, { commandBlocks: [good, bad].map((pos, i) => ({
        pos, kind: "impulse" as const, facing: "south" as const, alwaysActive: false, command: `function demo:${i ? "bad" : "good"}`,
      })) }, log);
      for (const [x, y, z] of [good, bad]) {
        await javaAction(java, { run: `setblock ${x} ${y} ${z + 1} ${javaButton({ label: "", pos: [x, y, z + 1], facing: "south" }, false)}` }, log);
      }
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "world"), { recursive: true });
    } finally { await java.stop(); }

    const file = join(work, "actions.json"), out = join(work, "out");
    writeFileSync(file, JSON.stringify({ actions: [
      { do: "move", to: [6.5, -60, 7.5], land: true },
      { do: "press", at: [4, -59, 5], label: "good" },
      { do: "expect", storage: "demo:", key: "solved", value: 2 },
      { do: "hold", item: "minecraft:iron_pickaxe" },
      { do: "break", at: [6, -60, 10] },
      { do: "expect", at: [6, -60, 10], block: "minecraft:air" },
      { do: "jump" },
      { do: "expect", storage: "demo:", key: "solved", value: 3, ticks: 5 },
      { do: "move", to: [6.5, -55, 7.5], land: true },
      { do: "press", at: [8, -59, 5], label: "bad" },
      { do: "wait", ticks: 5 },
    ] }));
    const result = spawnSync(process.execPath, [join(repoRoot, "tools/handoff-worlds.ts"), "--maps-only", "--out", out, "--ticks", "60",
      "--map", `with=${join(work, "world")}`, "--map", `without=${join(work, "world")}`, "--actions", `with=${file}`],
      { cwd: repoRoot, stdio: "inherit", timeout: 500_000 });
    const { worlds } = JSON.parse(readFileSync(join(out, "handoff.json"), "utf8")) as { worlds: World[] };
    const markdown = readFileSync(join(out, "handoff.md"), "utf8");
    const actions = worlds[0]!.bedrockActions!.player.actions;
    console.log(JSON.stringify(actions));
    expect(worlds.map(({ name, ok }) => [name, ok])).toEqual([["with", false], ["without", true]]);
    expect(result.status).toBe(1);
    expect(actions.map(({ done, stopped }) => [done, stopped])).toEqual([
      ...Array.from({ length: 7 }, () => [true, false]), [false, false], [false, false], [true, true],
    ]);
    expect(actions[7]!.error).toContain("expected 3, found 2");
    expect(actions[8]!.error).toContain("does not stand there");
    expect(actions[9]!.stopReason).toContain("time budget exceeded");
    // Not the floor under the destination (#1787)
    expect(actions[8]!.route).toEqual({ from: [6.5, -60, 7.5], way: "none", end: [6, -60, 7] });
    expect(markdown).toContain("| with.mcworld | 9 | 経路なし | 6.5 -60 7.5 | 6.5 -55 7.5 |");
    expect(actions[1]!.started).toBe(1);
    expect(actions[9]!.started).toBe(2);
    const summary = (name: string) => markdown.split("\n").find((line) => line.startsWith(`| ${name}.mcworld |`));
    expect(summary("with")).toMatch(/\| 10 \/ 11 件目で停止 \| 要確認 \|$/);
    expect(summary("without")).toMatch(/\| 操作は未確認 \| 通過 \|$/);
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 600_000);

/** Every other operation in a made-up world: once where the player can do it, judged by the world's own state, and once where not (#1732). */
it("handoff:worlds walks, throws, uses, moves items and hits, and tells when it could not", async () => {
  await setupJavaGrammar(javaGrammarSources().find((source) => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-handoff-inputs-"));
  try {
    const flag = (key: string) => `run data modify storage demo: ${key} set value 1`;
    const count = (key: string, condition: string) => `execute store result storage demo: ${key} int 1 ${condition}`;
    const datapack: ScenarioDatapack = { functions: {
      "demo:tick": [
        `execute positioned 14.5 -60 8.5 if entity @a[distance=..1] ${flag("walked")}`,
        "execute positioned 20.5 -60 4.5 as @a[distance=..0.8] run tp @s 20.5 -60 20.5",
        `execute positioned 6.5 -60 14.5 as @e[type=item,distance=..3] ${flag("landed")}`,
        `execute positioned 6.5 -60 14.5 store result storage demo: thrown int 1 run data get entity @e[type=item,distance=..3,limit=1] Item.count`,
        // Only while the player sneaks: the flag comes on, and goes off again
        `execute as @a if predicate demo:sneak ${flag("sneaking")}`,
        `execute if data storage demo: {sneaking:1} as @a unless predicate demo:sneak ${flag("stood_up")}`,
        count("chest", "run data get block 4 -60 24 Items[{Slot:3b}].count"),
        count("packed", 'if data block 4 -60 24 Items[{Slot:5b,id:"minecraft:bundle"}]'),
        `execute if entity @e[type=splash_potion] ${flag("splashed")}`,
        count("chickens", "if entity @e[type=chicken]"),
        `execute if entity @e[type=small_fireball] ${flag("shot")}`,
        `execute positioned 36.5 -59 18.5 if entity @e[type=wind_charge,distance=..3] ${flag("struck")}`,
        // The world spawn is inside a floor one block thick, which a player put there falls through (#1716).
        `execute positioned 40.5 -49 40.5 if entity @a[distance=..0.8] ${flag("on_floor")}`,
        `execute positioned 6.5 -60 41.5 if entity @a[distance=..0.5] ${flag("crawled")}`,
        `execute positioned 28.5 -60 24.5 if entity @a[distance=..0.4] ${flag("still")}`,
        `execute positioned 29.3 -60 24.5 if entity @a[distance=..0.2] ${flag("pushed")}`,
        `execute if data entity @e[type=interaction,limit=1] interaction ${flag("box.opened")}`,
        "execute if data entity @e[type=interaction,limit=1] interaction run scoreboard players set #opened demo 7",
      ],
      "demo:gear": ["give @a diamond 5", "give @a dirt 2", "give @a cobblestone 64", "give @a iron_axe", "give @a red_dye", "give @a bundle", "give @a splash_potion"],
      "demo:shoot": ["schedule function demo:fire 40t"],
      "demo:fire": ["setblock 24 -55 28 redstone_block"],
      "demo:charge": ["summon wind_charge 36.5 -58.5 8.5"],
      "demo:push": ["schedule function demo:extend 40t"],
      "demo:extend": ["setblock 26 -60 24 redstone_block"],
    }, functionTags: { "minecraft:tick": { values: ["demo:tick"] } }, predicates: {
      "demo:sneak": { type: "minecraft:entity_properties", entity: "this", predicate: { "minecraft:flags": { is_sneaking: true } } },
    } };
    const buttons: [Vec3, string][] = [[[4, -59, 4], "gear"], [[8, -59, 4], "shoot"], [[12, -59, 4], "push"], [[15, -59, 4], "charge"]];
    const java = await startScenarioJava(datapack);
    try {
      await java.exec("tick freeze");
      const log: string[] = [];
      for (const run of ["forceload add 0 0 47 47", "gamerule spawn_mobs false", "scoreboard objectives add demo dummy", "setblock 40 -50 40 stone", "fill 43 0 45 46 0 45 stone", "setworldspawn 40 -50 40"]) await javaAction(java, { run }, log);
      await loadScenarioDatapack(java, datapack, log);
      await javaAction(java, { commandBlocks: buttons.map(([pos, name]) => ({
        pos, kind: "impulse" as const, facing: "south" as const, alwaysActive: false, command: `function demo:${name}`,
      })) }, log);
      for (const [[x, y, z]] of buttons) {
        await javaAction(java, { run: `setblock ${x} ${y} ${z + 1} ${javaButton({ label: "", pos: [x, y, z + 1], facing: "south" }, false)}` }, log);
      }
      for (const run of [
        // A step on the way, and a wall
        "setblock 11 -60 8 stone", "fill 17 -60 6 17 -58 10 stone",
        "setblock 4 -60 24 chest", "item replace block 4 -60 24 container.0 with emerald 3", 'setblock 6 -60 24 barrel{lock:{items:"minecraft:barrier"}}',
        "setblock 8 -60 24 oak_log", 'setblock 10 -60 24 oak_sign[rotation=8]{front_text:{messages:["a","","",""]}}', "setblock 12 -60 24 glass",
        'summon chicken 6.5 -60 30.5 {NoAI:1b,Health:1f}',
        // High enough that a fireball shot downwards does not end on the floor before it comes within reach (#1772)
        "setblock 24 -56 28 dispenser[facing=west]", "item replace block 24 -56 28 container.0 with fire_charge", "setblock 12 -58 28 stone",
        "setblock 27 -60 24 piston[facing=east]",
        // A roof one block above the floor
        "fill 4 -59 40 8 -59 42 stone",
        // The nearer of the two marked spots has no interaction beside it.
        "summon interaction 16.5 -60 30.5", 'summon marker 16.5 -60 30.5 {Tags:["demo_spot"]}',
        'summon marker 16.5 -60 29 {Tags:["demo_spot"]}', 'summon marker 16.5 -60 26 {Tags:["demo_bare"]}',
      ]) await javaAction(java, { run }, log);
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "world"), { recursive: true });
    } finally { await java.stop(); }

    const chest: Vec3 = [4, -60, 24], judge = (key: string, value: number) => ({ do: "expect", storage: "demo:", key, value });
    // [operation, the error when the player cannot do it]
    const steps: [{ do: string; [key: string]: unknown }, string?][] = [
      [judge("on_floor", 1)],
      [{ do: "move", to: [6.5, -60, 7.5] }],
      [judge("sneaking", 1), "expected 1, found nothing"],
      [{ do: "sneak", hold: 5 }],
      [judge("sneaking", 1)],
      [judge("stood_up", 1)],
      // Under the low roof only while lying down
      [{ do: "move", to: [6.5, -60, 38.5] }],
      [{ do: "walk", to: [6.5, -60, 44.5] }, "the way is blocked"],
      [judge("crawled", 1), "expected 1, found nothing"],
      [{ do: "crawl" }],
      [{ do: "walk", to: [6.5, -60, 44.5] }],
      [judge("crawled", 1)],
      [{ do: "crawl", on: false }],
      [{ do: "move", to: [6.5, -60, 7.5] }],
      [{ do: "throw" }, "the hand has 0 items"],
      [{ do: "use", at: [6, -61, 9] }, "the hand is empty"],
      [{ do: "use_item" }, "the hand is empty"],
      [{ do: "pack", item: "minecraft:dirt" }, "no bundle in the inventory"],
      [{ do: "press", at: [4, -59, 5], label: "gear", ticks: 20 }],
      // Over the step, into the wall, and onto a spot that moves the player away
      [{ do: "move", to: [8.5, -60, 8.5] }],
      [{ do: "walk", to: [14.5, -60, 8.5] }],
      [judge("walked", 1)],
      [{ do: "walk", to: [19.5, -60, 8.5] }, "the way is blocked"],
      [{ do: "move", to: [20.5, -60, 8.5] }],
      [{ do: "walk", to: [20.5, -60, 1.5] }],
      [{ do: "move", to: [6.5, -60, 11.5] }],
      [{ do: "hold", item: "minecraft:diamond" }],
      [{ do: "throw", count: 6 }, "the hand has 5 items"],
      [{ do: "throw", count: 2, toward: [6.5, -60, 15.5] }],
      [judge("landed", 1)],
      [judge("thrown", 2)],
      [{ do: "move", to: [6.5, -60, 22.5] }],
      [{ do: "put", at: chest, item: "minecraft:diamond", count: 4 }, "3 of 4 minecraft:diamond there"],
      [{ do: "put", at: chest, item: "minecraft:diamond", count: 1, slot: 0 }, "no room"],
      [{ do: "put", at: chest, item: "minecraft:diamond", count: 2, slot: 3 }],
      [judge("chest", 2)],
      // What was in the slot comes out, and goes back in.
      [{ do: "put", at: chest, item: "minecraft:dirt", count: 2, slot: 3, swap: true }],
      [{ do: "take", at: chest, item: "minecraft:diamond" }, "0 of 1 minecraft:diamond there"],
      [{ do: "put", at: chest, item: "minecraft:diamond", count: 2, slot: 3, swap: true }],
      [{ do: "put", at: chest, item: "minecraft:emerald", count: 1, slot: 3, swap: true }, "0 of 1 minecraft:emerald there"],
      [{ do: "take", at: chest, item: "minecraft:emerald", count: 3 }],
      [{ do: "take", at: chest, item: "minecraft:emerald" }, "0 of 1 minecraft:emerald there"],
      // Into the bundle, which goes into the chest with what it holds
      [{ do: "pack", item: "minecraft:emerald", count: 5 }, "of 5 minecraft:emerald there"],
      [{ do: "pack", item: "minecraft:emerald", count: 1 }],
      // The emerald is in there: a stack of 64 would fit into an empty bundle only.
      [{ do: "pack", item: "minecraft:cobblestone", count: 64 }, "weight limit"],
      [{ do: "put", at: chest, item: "minecraft:emerald", count: 3, slot: 6 }, "2 of 3 minecraft:emerald there"],
      [{ do: "put", at: chest, item: "minecraft:bundle", slot: 5 }],
      [judge("packed", 1)],
      [{ do: "hold", item: "minecraft:splash_potion" }],
      [{ do: "use_item", toward: [16.5, -58, 22.5] }],
      [judge("splashed", 1)],
      [{ do: "hold", item: "minecraft:emerald" }],
      [{ do: "put", at: [6, -60, 24], item: "minecraft:emerald" }, "the container is locked"],
      [{ do: "put", at: [8, -60, 24], item: "minecraft:emerald" }, "not a container: minecraft:oak_log"],
      [{ do: "use", at: [8, -60, 24] }, "minecraft:emerald does nothing there"],
      [{ do: "hold", item: "minecraft:iron_axe" }],
      [{ do: "use", at: [8, -60, 24], face: "north" }],
      [{ do: "expect", at: [8, -60, 24], block: "minecraft:stripped_oak_log" }],
      [{ do: "hold", item: "minecraft:red_dye" }],
      [{ do: "use", at: [10, -60, 24], face: "north" }],
      [{ do: "throw" }, "the hand has 0 items"],
      [{ do: "hold", item: "minecraft:dirt" }],
      [{ do: "use", at: [12, -61, 24] }, "minecraft:dirt does nothing there"],
      [{ do: "use", at: [12, -60, 24], face: "north" }],
      [{ do: "expect", at: [12, -60, 23], block: "minecraft:dirt" }],
      [{ do: "use", at: [20, -61, 24] }, "too far"],
      [{ do: "move", to: [6.5, -60, 28.5] }],
      [judge("chickens", 1)],
      [{ do: "hit", type: "minecraft:cow" }, "no minecraft:cow"],
      [{ do: "hit", type: "minecraft:chicken", at: [6.5, -60, 40.5] }, "no minecraft:chicken"],
      [{ do: "hit", type: "minecraft:chicken" }],
      [judge("chickens", 0)],
      [{ do: "move", to: [8.5, -60, 7.5] }],
      [{ do: "press", at: [8, -59, 5], label: "shoot", ticks: 1 }],
      [{ do: "move", to: [12.5, -57, 28.5], ticks: 1 }],
      [{ do: "hit", type: "minecraft:small_fireball", ticks: 100 }],
      [judge("shot", 1)],
      // A hovering wind charge flies where the player looks, which misses it first.
      [{ do: "move", to: [15.5, -60, 7.5], route: false }],
      [{ do: "press", at: [15, -59, 5], label: "charge" }],
      [{ do: "move", to: [36.5, -60, 6.5] }],
      [{ do: "hit", type: "minecraft:wind_charge_projectile", toward: [46.5, -58.4, 6.5] }, "not in the line of sight"],
      [{ do: "expect", storage: "demo:", key: "struck", value: 1, ticks: 5 }, "expected 1, found nothing"],
      [{ do: "hit", type: "minecraft:wind_charge_projectile", toward: [36.5, -58.3, 20.5] }],
      [judge("struck", 1)],
      [{ do: "move", to: [12.5, -60, 7.5] }],
      [{ do: "press", at: [12, -59, 5], label: "push", ticks: 1 }],
      // The piston pushes the player who has walked in front of it.
      [{ do: "move", to: [28.5, -60, 22.5], ticks: 1 }],
      [{ do: "walk", to: [28.5, -60, 24.5] }],
      [judge("still", 1)],
      [{ do: "expect", storage: "demo:", key: "pushed", value: 1, ticks: 60 }],
      [{ do: "move", to: [16.5, -60, 28.5] }],
      [{ do: "right_click", tag: "demo_nowhere" }, "no entity has the tag"],
      [{ do: "right_click", tag: "demo_bare" }, "no interaction entity within 1 block of an entity with the tag"],
      [{ do: "expect", score: "#opened", objective: "demo", value: 7 }, "expected 7, found nothing"],
      [{ do: "right_click", tag: "demo_spot" }],
      [{ do: "expect", score: "#opened", objective: "demo", value: 7 }],
      [{ do: "expect", score: "#opened", objective: "demo", value: 8 }, "expected 8, found 7"],
      [judge("box.opened", 1)],
      [judge("box.closed", 1), "expected 1, found nothing"],
      // On a floor at y 1, where the player's height is rounded to just under it (#1787).
      // Last: the chicken is gone once the player has been this far from it.
      [{ do: "move", to: [43.5, 1, 45.5] }],
      [{ do: "move", to: [46.5, 1, 45.5] }],
    ];
    const file = join(work, "actions.json"), out = join(work, "out");
    writeFileSync(file, JSON.stringify({ actions: steps.map(([step]) => ({ ticks: step.do === "expect" ? 20 : 5, ...step })) }));
    spawnSync(process.execPath, [join(repoRoot, "tools/handoff-worlds.ts"), "--maps-only", "--out", out, "--ticks", "60",
      "--map", `inputs=${join(work, "world")}`, "--actions", `inputs=${file}`], { cwd: repoRoot, stdio: "inherit", timeout: 500_000 });
    const { worlds } = JSON.parse(readFileSync(join(out, "handoff.json"), "utf8")) as { worlds: World[] };
    const actions = worlds[0]!.bedrockActions!.player.actions;
    console.log(actions.map((action, i) => `${i} ${JSON.stringify(steps[i]![0])} ${action.error ?? "ok"} ${action.position} ${JSON.stringify(action.route)}`).join("\n"));
    expect(actions.map(({ done, stopped }) => [done, stopped])).toEqual(steps.map(([, error]) => [error === undefined, false]));
    for (const [i, [, error]] of steps.entries()) if (error) expect(actions[i]!.error).toContain(error);
    const at = (step: object) => actions[steps.findIndex(([other]) => JSON.stringify(other) === JSON.stringify(step))]!.position!;
    // Around the wall, over open ground, and farther than the search goes. The move without a search is marked (#1787).
    const way = (...to: Vec3) => actions[steps.findIndex(([step]) => step.do === "move" && String(step.to) === String(to))]!.route;
    expect(way(20.5, -60, 8.5)?.way).toBe("found");
    expect(way(46.5, 1, 45.5)?.way).toBe("found");
    expect(way(6.5, -60, 22.5)).toEqual({ from: [6.5, -60, 11.5], way: "found" });
    expect(way(6.5, -60, 38.5)).toEqual({ from: [6.5, -60, 7.5], way: "far" });
    expect(steps.flatMap(([step], i) => step.do === "move" && !actions[i]!.route ? [step.route] : [])).toEqual([false]);
    // Moved away by the world, which ends the walk
    expect(at({ do: "walk", to: [20.5, -60, 1.5] })[2]).toBeCloseTo(20.5, 0);
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 600_000);

/** Looking, blocks at a random place and the respawn, judged by the world's own state (#1745). */
it("handoff:worlds looks, presses a button at a random place and respawns", async () => {
  await setupJavaGrammar(javaGrammarSources().find((source) => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-handoff-look-"));
  try {
    const flag = (key: string) => `run data modify storage demo: ${key} set value 1`;
    const lookingAt = (tag: string) => ({ type: "minecraft:entity_properties", entity: "this", predicate: {
      "minecraft:type_specific/player": { looking_at: { "minecraft:nbt": `{Tags:["${tag}"]}` } },
    } });
    // Floor buttons on command blocks, which stand apart: a button also powers the command blocks beside its own.
    const board: Vec3[] = Array.from({ length: 9 }, (_, i) => [18 + i % 3 * 2, -60, 6 + Math.floor(i / 3) * 2]);
    const datapack: ScenarioDatapack = { functions: {
      "demo:tick": [
        `execute as @a if predicate demo:above ${flag("above")}`,
        `execute as @a if predicate demo:beside ${flag("beside")}`,
        `execute if data storage demo: {died:1} positioned 34.5 -60 34.5 if entity @a[distance=..0.8] ${flag("at_world_spawn")}`,
        `execute if data storage demo: {died:2} positioned 40.5 -60 8.5 if entity @a[distance=..0.8] ${flag("at_own_spawn")}`,
      ],
      "demo:place": ["execute store result score #spot demo run random value 0..8",
        ...board.map(([x, y, z], i) => `execute if score #spot demo matches ${i} run setblock ${x} ${y + 1} ${z} stone_button[face=floor]`)],
      "demo:found": ["scoreboard players add #found demo 1", "fill 18 -59 6 22 -59 10 air", "execute if score #found demo matches ..2 run schedule function demo:place 10t"],
      "demo:gear": ["give @a iron_axe"],
      // The world spawn moves after the player has come.
      "demo:die": ["setworldspawn 34 -60 34", "data modify storage demo: died set value 1", "kill @a"],
      "demo:later": ["spawnpoint @a 40 -60 8", "execute in the_nether run tp @a 6.5 120 6.5", "schedule function demo:die_again 40t"],
      "demo:die_again": ["data modify storage demo: died set value 2", "kill @a"],
    }, functionTags: { "minecraft:tick": { values: ["demo:tick"] } }, predicates: { "demo:above": lookingAt("demo_above"), "demo:beside": lookingAt("demo_beside") } };
    const buttons: [Vec3, string][] = [[[4, -59, 4], "gear"], [[8, -59, 4], "place"], [[12, -59, 4], "die"], [[15, -59, 4], "later"]];
    const java = await startScenarioJava(datapack);
    try {
      await java.exec("tick freeze");
      const log: string[] = [];
      for (const run of ["forceload add 0 0 47 47", "gamerule spawn_mobs false", "scoreboard objectives add demo dummy", "setworldspawn 6 -60 8"]) await javaAction(java, { run }, log);
      await loadScenarioDatapack(java, datapack, log);
      await javaAction(java, { commandBlocks: [...buttons, ...board.map((pos): [Vec3, string] => [pos, "found"])].map(([pos, name]) => ({
        pos, kind: "impulse" as const, facing: "south" as const, alwaysActive: false, command: `function demo:${name}`,
      })) }, log);
      for (const [[x, y, z]] of buttons) {
        await javaAction(java, { run: `setblock ${x} ${y} ${z + 1} ${javaButton({ label: "", pos: [x, y, z + 1], facing: "south" }, false)}` }, log);
      }
      for (const run of ["setblock 7 -60 24 oak_log", 'summon interaction 6.5 -54 20.5 {Tags:["demo_above"]}', 'summon interaction 12.5 -59 20.5 {Tags:["demo_beside"]}']) {
        await javaAction(java, { run }, log);
      }
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "world"), { recursive: true });
    } finally { await java.stop(); }

    const judge = (key: string, value: number) => ({ do: "expect", storage: "demo:", key, value });
    const found = (value: number) => ({ do: "expect", score: "#found", objective: "demo", value });
    const range = { do: "press", block: "minecraft:stone_button", from: [18, -59, 6], to: [22, -59, 10] };
    const gear = { do: "press", block: "minecraft:stone_button", from: [6, -60, 8], to: [2, -58, 3] };
    // [operation, the error when the player cannot do it]
    const steps: [{ do: string; [key: string]: unknown }, string?][] = [
      [{ do: "move", to: [6.5, -60, 16.5] }],
      [judge("above", 1), "expected 1, found nothing"],
      [{ do: "look", at: [6.5, -53.5, 20.5] }],
      [judge("above", 1)],
      [judge("beside", 1), "expected 1, found nothing"],
      [{ do: "look", entity: "@e[tag=demo_nowhere]" }, "no entity matches the selector"],
      [{ do: "look", entity: "@e[type=je2be:interaction,tag=demo_beside]" }],
      [judge("beside", 1)],
      [{ do: "move", to: [6.5, -60, 7.5] }],
      [{ ...gear, ticks: 1 }],
      [{ ...gear, ticks: 30 }, "is still pressed"],
      [{ do: "press", at: [8, -59, 5], label: "place" }],
      [range, "too far"],
      [{ do: "move", to: [20.5, -60, 12.5] }],
      ...[1, 2, 3].flatMap((n): typeof steps => [[{ ...range, ticks: 20 }], [found(n)]]),
      [range, "no minecraft:stone_button in the range"],
      [{ do: "move", to: [7.5, -60, 22.5] }],
      [{ do: "hold", item: "minecraft:iron_axe" }],
      [{ do: "use", block: "minecraft:oak_log", from: [4, -60, 23], to: [10, -58, 26], face: "north" }],
      [{ do: "expect", at: [7, -60, 24], block: "minecraft:stripped_oak_log" }],
      [{ do: "respawn" }, "the player did not die"],
      [{ do: "move", to: [12.5, -60, 7.5] }],
      [{ do: "press", at: [12, -59, 5], label: "die" }],
      [{ do: "jump" }, "the simulated player is dead"],
      [{ do: "respawn" }],
      [judge("at_world_spawn", 1)],
      // The player can act again, and comes back from the Nether, where the work sends it, to its own spawn point.
      [{ do: "move", to: [15.5, -60, 7.5] }],
      [{ do: "press", at: [15, -59, 5], label: "later" }],
      [{ do: "respawn", ticks: 100 }],
      [judge("at_own_spawn", 1)],
    ];
    const file = join(work, "actions.json"), out = join(work, "out");
    writeFileSync(file, JSON.stringify({ actions: steps.map(([step]) => ({ ticks: step.do === "expect" ? 20 : 5, ...step })) }));
    spawnSync(process.execPath, [join(repoRoot, "tools/handoff-worlds.ts"), "--maps-only", "--out", out, "--ticks", "60",
      "--map", `look=${join(work, "world")}`, "--actions", `look=${file}`], { cwd: repoRoot, stdio: "inherit", timeout: 500_000 });
    const { worlds } = JSON.parse(readFileSync(join(out, "handoff.json"), "utf8")) as { worlds: World[] };
    const actions = worlds[0]!.bedrockActions!.player.actions;
    console.log(actions.map((action, i) => `${i} ${JSON.stringify(steps[i]![0])} ${action.error ?? "ok"} ${action.position}`).join("\n"));
    expect(actions.map(({ done, stopped }) => [done, stopped])).toEqual(steps.map(([, error]) => [error === undefined, false]));
    for (const [i, [, error]] of steps.entries()) if (error) expect(actions[i]!.error).toContain(error);
    // It did leave for the Nether.
    expect(actions[steps.findIndex(([step]) => step.label === "later")]!.position![1]).toBeGreaterThan(0);
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 600_000);

/** A drawn answer, crafts and a circuit far from where the player came in, judged by the world's own state (#1717). */
it("handoff:worlds does what a drawn answer asks for, crafts at a table, and runs circuits around the player", async () => {
  await setupJavaGrammar(javaGrammarSources().find((source) => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-handoff-drawn-"));
  try {
    const flag = (key: string) => `run data modify storage demo: ${key} set value 1`;
    const colors = ["red", "lime", "blue"];
    const datapack: ScenarioDatapack = { functions: {
      "demo:tick": [
        ...colors.map((color, i) => `execute if data storage demo: {answers:[${i}]} if block 20 -60 12 ${color}_wool ${flag("solved")}`),
        `execute if entity @a[nbt={Inventory:[{id:"minecraft:golden_sword",components:{"minecraft:custom_data":{made:1b}}}]}] ${flag("marked")}`,
      ],
      "demo:draw": [
        ...colors.map((color) => `give @a ${color}_wool`), "give @a gold_ingot 5", "give @a stick 2",
        "data modify storage demo: answers set value [9]", "execute store result storage demo: answers[0] int 1 run random value 0..2",
      ],
      "demo:crafted": ["scoreboard players add #crafted demo 1", "advancement revoke @a only demo:crafted"],
    }, functionTags: { "minecraft:tick": { values: ["demo:tick"] } }, advancements: {
      "demo:crafted": { criteria: { test: { trigger: "minecraft:recipe_crafted", conditions: { recipes: "demo:sword" } } }, rewards: { function: "demo:crafted" } },
    }, recipes: {
      "demo:sword": { type: "minecraft:crafting_shaped", pattern: ["G", "G", "S"], key: { G: "minecraft:gold_ingot", S: "minecraft:stick" },
        result: { id: "minecraft:golden_sword", components: { "minecraft:custom_data": { made: true } } } },
    } };
    const java = await startScenarioJava(datapack);
    try {
      await java.exec("tick freeze");
      const log: string[] = [];
      for (const run of ["forceload add 0 0 31 31", "gamerule spawn_mobs false", "scoreboard objectives add demo dummy", "scoreboard players set #crafted demo 0", "setworldspawn 6 -60 8", "forceload add 0 192 15 207"]) await javaAction(java, { run }, log);
      await loadScenarioDatapack(java, datapack, log);
      await javaAction(java, { commandBlocks: [{ pos: [4, -59, 4], kind: "impulse", facing: "south", alwaysActive: false, command: "function demo:draw" }, { pos: [6, -59, 197], kind: "impulse", facing: "south", alwaysActive: false, command: "setblock 4 -61 200 redstone_torch" }] }, log);
      for (const run of [`setblock 4 -59 5 ${javaButton({ label: "", pos: [4, -59, 5], facing: "south" }, false)}`, "setblock 12 -60 12 crafting_table",
        // The torch that the button brings opens the door.
        `setblock 6 -59 198 ${javaButton({ label: "", pos: [6, -59, 198], facing: "south" }, false)}`, "fill 4 -60 198 4 -60 203 stone", "setblock 4 -59 200 iron_door[half=lower,facing=south]", "setblock 4 -58 200 iron_door[half=upper,facing=south]", "forceload remove all"]) {
        await javaAction(java, { run }, log);
      }
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "world"), { recursive: true });
    } finally { await java.stop(); }

    const far = [{ do: "move", to: [4.5, -60, 197.5] }, { do: "press", at: [6, -59, 198] }] as const;
    const answer = (value: number) => ({ storage: "demo:", key: "answers.0", value });
    const crafted = (value: number) => ({ do: "expect", score: "#crafted", objective: "demo", value });
    const sword = { do: "craft", at: [12, -60, 12], uses: { "minecraft:gold_ingot": 2, "minecraft:stick": 1 }, item: "minecraft:golden_sword" };
    // [operation, the error when the player cannot do it]
    const steps: [{ do: string; [key: string]: unknown }, string?][] = [
      [{ do: "move", to: [6.5, -60, 7.5] }],
      [{ do: "press", at: [4, -59, 5] }],
      [{ do: "move", to: [20.5, -60, 10.5] }],
      // One of the three
      ...colors.flatMap((color, i): typeof steps => [
        [{ do: "hold", item: `minecraft:${color}_wool`, when: answer(i) }],
        [{ do: "use", at: [20, -61, 12], when: [answer(i), { at: [20, -60, 12], block: "minecraft:air" }] }],
      ]),
      [{ do: "expect", storage: "demo:", key: "solved", value: 1 }],
      // Would fail if it were done
      [{ do: "break", at: [20, -40, 12], when: [{ score: "#crafted", objective: "demo", value: 0 }, { score: "#crafted", objective: "demo", value: 1 }] }],
      [{ do: "move", to: [13.5, -60, 10.5] }],
      [{ ...sword, at: [13, -60, 12] }, "not a crafting table: minecraft:air"],
      [{ ...sword, uses: { "minecraft:gold_ingot": 6 } }, "5 of 6 minecraft:gold_ingot in the inventory"],
      // The runtime does not take this for the recipe.
      [{ ...sword, uses: { "minecraft:gold_ingot": 1 } }],
      [crafted(1), "expected 1, found 0"],
      [sword],
      [crafted(1)],
      [{ do: "expect", storage: "demo:", key: "marked", value: 1 }],
      // The table is still open.
      [sword],
      [crafted(2)],
      [sword, "0 of 2 minecraft:gold_ingot in the inventory"],
      ...far.map((step): typeof steps[number] => [step]),
      [{ do: "move", to: [4.5, -59, 198.7] }],
      [{ do: "walk", to: [4.5, -59, 202.5] }],
    ];
    const file = join(work, "actions.json"), out = join(work, "out");
    writeFileSync(file, JSON.stringify({ actions: steps.map(([step]) => ({ ticks: step.do === "expect" ? 20 : 5, ...step })) }));
    spawnSync(process.execPath, [join(repoRoot, "tools/handoff-worlds.ts"), "--maps-only", "--out", out, "--ticks", "60",
      "--map", `drawn=${join(work, "world")}`, "--actions", `drawn=${file}`], { cwd: repoRoot, stdio: "inherit", timeout: 500_000 });
    const { worlds } = JSON.parse(readFileSync(join(out, "handoff.json"), "utf8")) as { worlds: World[] };
    const actions = worlds[0]!.bedrockActions!.player.actions;
    console.log(actions.map((action, i) => `${i} ${JSON.stringify(steps[i]![0])} ${action.skipped ? "skipped" : action.error ?? "ok"} ${action.position}`).join("\n"));
    expect(actions.map(({ done, stopped }) => [done, stopped])).toEqual(steps.map(([, error]) => [error === undefined, false]));
    for (const [i, [, error]] of steps.entries()) if (error) expect(actions[i]!.error).toContain(error);
    // Two colors of two steps each, and the one that no state allows. They take no tick.
    const skipped = actions.filter((action) => action.skipped);
    expect(skipped.map(({ runTick }) => runTick.ticks)).toEqual([0, 0, 0, 0, 0]);
    expect(actions[steps.findIndex(([{ do: kind }]) => kind === "break")]!.skipped).toBe(true);
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 600_000);

/** To the Nether, far away in it and back, judged by the world's own state and a circuit there (#1809). */
it("handoff:worlds moves the player to the Nether, where it stands and presses buttons", async () => {
  await setupJavaGrammar(javaGrammarSources().find((source) => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-handoff-nether-"));
  try {
    const flag = (key: string) => `run data modify storage demo: ${key} set value 1`;
    const datapack: ScenarioDatapack = { functions: {
      "demo:tick": [
        `execute in the_nether positioned 6.5 64 7.5 if entity @a[distance=..0.8] ${flag("near")}`,
        `execute in the_nether positioned 6.5 64 199.5 if entity @a[distance=..0.8] ${flag("far")}`,
        `execute if data storage demo: {far:1} in overworld positioned 6.5 -60 7.5 if entity @a[distance=..0.8] ${flag("back")}`,
      ],
      "demo:pressed": ["scoreboard players add #pressed demo 1"],
    }, functionTags: { "minecraft:tick": { values: ["demo:tick"] } } };
    const java = await startScenarioJava(datapack);
    try {
      await java.exec("tick freeze");
      const log: string[] = [];
      for (const run of ["gamerule spawn_mobs false", "scoreboard objectives add demo dummy", "setworldspawn 6 -60 8", "forceload add 0 0 15 15"]) await javaAction(java, { run }, log);
      await loadScenarioDatapack(java, datapack, log);
      for (const z of [0, 192]) for (const run of [
        `forceload add 0 ${z} 15 ${z + 15}`, `fill 0 60 ${z} 15 63 ${z + 15} stone`, `fill 0 64 ${z} 15 70 ${z + 15} air`,
        `setblock 4 65 ${z + 4} command_block[facing=south]{Command:"function demo:pressed"}`,
        `setblock 4 65 ${z + 5} ${javaButton({ label: "", pos: [4, 65, z + 5], facing: "south" }, false)}`,
        // The button's torch lights the lamp.
        `setblock 8 65 ${z + 4} command_block[facing=south]{Command:"setblock 10 64 ${z + 4} redstone_torch"}`,
        `setblock 8 65 ${z + 5} ${javaButton({ label: "", pos: [8, 65, z + 5], facing: "south" }, false)}`,
        `setblock 11 64 ${z + 4} redstone_lamp`,
      ]) await javaAction(java, { run: `execute in the_nether run ${run}` }, log);
      // What the world itself keeps loaded would hide whether the operations load the chunks.
      for (const run of ["forceload remove all", "execute in the_nether run forceload remove all"]) await javaAction(java, { run }, log);
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "world"), { recursive: true });
    } finally { await java.stop(); }

    const judge = (key: string) => ({ do: "expect", storage: "demo:", key, value: 1 });
    const there = (z: number, key: string, pressed: number, move: object): { do: string; [key: string]: unknown }[] => [
      { do: "move", to: [6.5, 64, z + 7.5], land: true, ...move },
      judge(key),
      { do: "press", at: [4, 65, z + 5] },
      { do: "expect", score: "#pressed", objective: "demo", value: pressed },
      { do: "press", at: [8, 65, z + 5] },
      { do: "expect", at: [11, 64, z + 4], block: "minecraft:lit_redstone_lamp" },
      { do: "walk", to: [6.5, 64, z + 10.5] },
    ];
    const steps = [
      ...there(0, "near", 1, { dimension: "nether" }),
      ...there(192, "far", 2, {}),
      { do: "move", to: [6.5, -60, 7.5], dimension: "overworld", land: true },
      judge("back"),
    ];
    const file = join(work, "actions.json"), out = join(work, "out");
    writeFileSync(file, JSON.stringify({ actions: steps.map((step) => ({ ticks: step.do === "expect" ? 20 : 5, ...step })) }));
    spawnSync(process.execPath, [join(repoRoot, "tools/handoff-worlds.ts"), "--maps-only", "--out", out, "--ticks", "60",
      "--map", `nether=${join(work, "world")}`, "--actions", `nether=${file}`], { cwd: repoRoot, stdio: "inherit", timeout: 500_000 });
    const { worlds } = JSON.parse(readFileSync(join(out, "handoff.json"), "utf8")) as { worlds: World[] };
    const actions = worlds[0]!.bedrockActions!.player.actions;
    console.log(actions.map((action, i) => `${i} ${JSON.stringify(steps[i])} ${action.error ?? "ok"} ${action.position} ${JSON.stringify(action.route)}`).join("\n"));
    expect(actions.map(({ done, stopped, error }) => [done, stopped, error])).toEqual(steps.map(() => [true, false, undefined]));
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 600_000);
