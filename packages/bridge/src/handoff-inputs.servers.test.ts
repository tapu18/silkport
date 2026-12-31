import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { repoRoot } from "./paths.ts";
import type { ActionInput, ActionResult } from "./probe-contract.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { javaAction } from "./scenario/run.ts";
import type { ScenarioDatapack, Vec3 } from "./scenario/types.ts";

/** Buttons, levers, interactions, blocks and mobs with and without something in front of them, all of which GameTest's own inputs reach (#1837, #1866). */
it("handoff:worlds tells which presses and clicks the line of sight does not reach", async () => {
  await setupJavaGrammar(javaGrammarSources().find((source) => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-handoff-sight-"));
  try {
    const wall = "face=wall,facing=south", stone = '{block_state:{Name:"minecraft:stone"}}';
    // [what is on the command block, what is in front of it, how the press gets there]. The player stands in front of it.
    const presses: [string, string[], ActionInput][] = [
      [`stone_button[${wall}]`, [], { ray: true }],
      // Where a work puts its own model over a button. These stopped the ray before #1816.
      [`stone_button[${wall}]`, [`summon block_display X -59 5 ${stone}`, "summon marker X.5 -58.5 5.2"], { ray: true }],
      [`lever[${wall}]`, ["summon marker X.5 -58.5 5.5"], { ray: true }],
      [`stone_button[${wall}]`, ["summon interaction X.5 -59 5.5 {width:0.8f,height:1f}"], { ray: false, blocked: "je2be:interaction" }],
      [`stone_button[${wall}]`, ["setblock X -59 6 glass"], { ray: false, blocked: "minecraft:glass" }],
      [`lever[${wall}]`, ["summon armor_stand X.5 -60 6"], { ray: false, blocked: "minecraft:armor_stand" }],
    ];
    // The front of a menu's interaction is flush with its text and just before its wall (#1864).
    const clicks: [string[], Pick<ActionInput, "blocked">][] = [
      [["setblock X -59 20 stone", "summon interaction X.5 -58.8 21.149 {width:0.3f,height:0.6f}", 'summon text_display X.5 -58.8 21.299 {text:"a"}'], {}],
      [["setblock X -59 22 glass", 'summon interaction X.5 -58.8 21.5 {width:0.6f,height:0.6f,Tags:["demo_glass"]}'], { blocked: "minecraft:glass" }],
      [["summon mannequin X.5 -60 22.3 {NoGravity:1b,immovable:1b}", "summon interaction X.5 -58.8 21.3 {width:0.6f,height:0.6f}"], { blocked: "je2be:mannequin" }],
    ];
    const x = (i: number) => 4 + i * 4, at = (i: number, command: string) => command.replaceAll("X", String(x(i)));
    // Every press counts, so that one done twice shows.
    const datapack: ScenarioDatapack = { functions: { "demo:press": ["scoreboard players add #pressed demo 1"],
      // A press must not click what is in front of the button instead.
      "demo:tick": ["execute as @e[type=interaction] if data entity @s interaction run tag @s add clicked",
        "execute store result score #clicked demo if entity @e[type=interaction,tag=clicked]"],
    }, functionTags: { "minecraft:tick": { values: ["demo:tick"] } } };
    const java = await startScenarioJava(datapack);
    try {
      await java.exec("tick freeze");
      const log: string[] = [];
      for (const run of ["forceload add 0 0 31 47", "gamerule spawn_mobs false", "scoreboard objectives add demo dummy", "scoreboard players set #pressed demo 0", "setworldspawn 6 -60 12"]) await javaAction(java, { run }, log);
      await loadScenarioDatapack(java, datapack, log);
      await javaAction(java, { commandBlocks: presses.map((_, i) => ({ pos: [x(i), -59, 4] as Vec3, kind: "impulse" as const, facing: "south" as const, alwaysActive: false, command: "function demo:press" })) }, log);
      for (const [i, [block, front]] of presses.entries()) for (const run of [`setblock X -59 5 ${block}`, ...front]) await javaAction(java, { run: at(i, run) }, log);
      for (const [i, [there]] of clicks.entries()) for (const run of there) await javaAction(java, { run: at(i, run) }, log);
      for (const run of [
        // Two rows south of the interactions: the player stands between them, at z 35.5.
        'setblock 4 -60 32 chest{Items:[{Slot:0b,id:"minecraft:iron_axe",count:1}]}', 'setblock 8 -60 32 chest{Items:[{Slot:0b,id:"minecraft:dirt",count:1}]}', "fill 8 -60 33 8 -59 33 glass",
        "setblock 12 -60 32 oak_log", "setblock 16 -60 32 oak_log", "setblock 20 -60 32 dirt", "setblock 24 -60 32 dirt", "fill 24 -60 33 24 -59 33 glass",
        "summon chicken 4.5 -60 38 {NoAI:1b}", "summon chicken 12.5 -60 38 {NoAI:1b}", "fill 11 -60 37 13 -59 37 glass", "setblock 16 -60 38 stone_pressure_plate",
      ]) await javaAction(java, { run }, log);
      // A floor button right below the eyes
      await javaAction(java, { run: "setblock 28 -60 12 stone_button[face=floor,facing=south]" }, log);
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "world"), { recursive: true });
    } finally { await java.stop(); }

    // [scene, x, operation, how it gets there]
    const others: [string, number, { do: string; [key: string]: unknown }, ActionInput?][] = [
      ["箱", 4, { do: "take", at: [4, -60, 32], item: "minecraft:iron_axe" }, {}],
      ["箱", 8, { do: "take", at: [8, -60, 32], item: "minecraft:dirt" }, { blocked: "minecraft:glass" }],
      ["道具", 12, { do: "hold", item: "minecraft:iron_axe" }],
      ["道具", 12, { do: "use", at: [12, -60, 32], face: "south" }, {}],
      ["裏の面", 16, { do: "use", at: [16, -60, 32], face: "north" }, { blocked: "minecraft:oak_log" }],
      ["壊す", 20, { do: "break", at: [20, -60, 32] }, {}],
      ["ガラスの奥", 24, { do: "break", at: [24, -60, 32] }, { blocked: "minecraft:glass" }],
      ["殴る", 4, { do: "hit", type: "minecraft:chicken" }, {}],
      ["ガラスの奥", 12, { do: "hit", type: "minecraft:chicken", at: [12.5, -60, 38] }, { blocked: "minecraft:glass" }],
      ["感圧板", 16, { do: "stand", at: [16, -60, 38], hold: 5 }],
    ];
    const score = (holder: string, value: number) => ({ do: "expect", score: holder, objective: "demo", value });
    const steps: [{ do: string; [key: string]: unknown }, ActionInput?][] = [
      ...presses.flatMap(([, , input], i): typeof steps => [
        [{ do: "move", to: [x(i) + 0.5, -60, 7.5] }], [{ do: "press", at: [x(i), -59, 5] }, input], [score("#pressed", i + 1)],
      ]),
      [score("#clicked", 0)],
      [{ do: "move", to: [28.5, -60, 13.1] }],
      [{ do: "press", at: [28, -60, 12] }, { ray: true }],
      // GameTest's right-click changes no advancement here.
      ...clicks.flatMap(([, input], i): typeof steps => [
        [{ do: "move", to: [x(i) + 0.5, -60, 24.1] }], [{ do: "left_click", at: [x(i) + 0.5, -58.8, 21.3] }, { ray: !input.blocked, ...input }], [{ do: "right_click", at: [x(i) + 0.5, -58.8, 21.3] }, { ...input, injected: true }],
      ]),
      [score("#clicked", clicks.length)],
      // attack() goes no farther than 3 blocks
      [{ do: "move", to: [4.5, -60, 24.5] }], [{ do: "left_click", at: [4.5, -58.8, 21.3] }, { ray: false }],
      [{ do: "move", to: [8.5, -60, 24.5] }], [{ do: "look", entity: "@e[type=je2be:interaction,tag=demo_glass]" }, { blocked: "minecraft:glass" }],
      ...others.flatMap(([scene, x, step, input]): typeof steps => [[{ do: "move", to: [x + 0.5, -60, 35.5], scene }], input ? [step, input] : [step]]),
    ];
    steps[0]![0].scene = "ボタンとクリック";
    const file = join(work, "actions.json"), out = join(work, "out");
    writeFileSync(file, JSON.stringify({ actions: steps.map(([step]) => ({ ticks: step.do === "expect" ? 20 : 5, ...step })) }));
    spawnSync(process.execPath, [join(repoRoot, "tools/handoff-worlds.ts"), "--maps-only", "--out", out, "--ticks", "60",
      "--map", `sight=${join(work, "world")}`, "--actions", `sight=${file}`], { cwd: repoRoot, stdio: "inherit", timeout: 500_000 });
    const { worlds } = JSON.parse(readFileSync(join(out, "handoff.json"), "utf8")) as { worlds: { ok: boolean; verdict: string; human: { scenes: { name: string; operations: number; unmet: number; gaps: object }[] }; bedrockActions?: { player: { actions: ActionResult[] } } }[] };
    const actions = worlds[0]!.bedrockActions!.player.actions;
    console.log(actions.map((action, i) => `${i} ${JSON.stringify(steps[i]![0])} ${action.error ?? "ok"} ${JSON.stringify(action.input)} ${JSON.stringify(action.route)}`).join("\n"));
    expect(actions.map(({ error, input }) => [error, input])).toEqual(steps.map(([, input]) => [undefined, input]));
    const markdown = readFileSync(join(out, "handoff.md"), "utf8"), { ok, verdict, human } = worlds[0]!;
    // The machine did everything, and a person could have done only some of the scenes that way (#1866).
    console.log(JSON.stringify(human));
    expect(human.scenes.slice(1).map(({ name, operations, unmet, gaps }) => [name, operations, unmet, gaps])).toEqual([
      ["箱", 4, 2, { sight: 1, screen: 2 }], ["道具", 4, 0, {}], ["裏の面", 2, 1, { sight: 1 }], ["壊す", 2, 0, {}],
      ["ガラスの奥", 4, 2, { sight: 2 }], ["殴る", 2, 1, { travel: 1 }], ["感圧板", 2, 0, {}],
    ]);
    expect([ok, verdict]).toEqual([true, "機械では進む（人の条件は未確認 5 場面）"]);
    expect(markdown).toContain(`| ${verdict} |`);
    expect(markdown).toContain("| sight.mcworld | ガラスの奥 | 4 | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 |");
    expect(markdown).toContain("| sight.mcworld | 7 | 3（je2be:interaction 1、armor_stand 1、glass 1） | 7 | 4（je2be:mannequin 2、glass 2） | 3 |");
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 600_000);
