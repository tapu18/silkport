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

/** Buttons, levers and interactions with and without something in front of them, all of which GameTest's own inputs reach (#1837). */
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
      [["setblock X -59 22 glass", "summon interaction X.5 -58.8 21.5 {width:0.6f,height:0.6f}"], { blocked: "minecraft:glass" }],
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
      for (const run of ["forceload add 0 0 31 31", "gamerule spawn_mobs false", "scoreboard objectives add demo dummy", "scoreboard players set #pressed demo 0", "setworldspawn 6 -60 12"]) await javaAction(java, { run }, log);
      await loadScenarioDatapack(java, datapack, log);
      await javaAction(java, { commandBlocks: presses.map((_, i) => ({ pos: [x(i), -59, 4] as Vec3, kind: "impulse" as const, facing: "south" as const, alwaysActive: false, command: "function demo:press" })) }, log);
      for (const [i, [block, front]] of presses.entries()) for (const run of [`setblock X -59 5 ${block}`, ...front]) await javaAction(java, { run: at(i, run) }, log);
      for (const [i, [there]] of clicks.entries()) for (const run of there) await javaAction(java, { run: at(i, run) }, log);
      // A floor button right below the eyes
      await javaAction(java, { run: "setblock 28 -60 12 stone_button[face=floor,facing=south]" }, log);
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "world"), { recursive: true });
    } finally { await java.stop(); }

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
        [{ do: "move", to: [x(i) + 0.5, -60, 24.5] }], [{ do: "left_click", at: [x(i) + 0.5, -58.8, 21.3] }, input], [{ do: "right_click", at: [x(i) + 0.5, -58.8, 21.3] }, { ...input, injected: true }],
      ]),
      [score("#clicked", clicks.length)],
    ];
    const file = join(work, "actions.json"), out = join(work, "out");
    writeFileSync(file, JSON.stringify({ actions: steps.map(([step]) => ({ ticks: step.do === "expect" ? 20 : 5, ...step })) }));
    spawnSync(process.execPath, [join(repoRoot, "tools/handoff-worlds.ts"), "--maps-only", "--out", out, "--ticks", "60",
      "--map", `sight=${join(work, "world")}`, "--actions", `sight=${file}`], { cwd: repoRoot, stdio: "inherit", timeout: 500_000 });
    const { worlds } = JSON.parse(readFileSync(join(out, "handoff.json"), "utf8")) as { worlds: { bedrockActions?: { player: { actions: ActionResult[] } } }[] };
    const actions = worlds[0]!.bedrockActions!.player.actions;
    console.log(actions.map((action, i) => `${i} ${JSON.stringify(steps[i]![0])} ${action.error ?? "ok"} ${JSON.stringify(action.input)}`).join("\n"));
    expect(actions.map(({ error, input }) => [error, input])).toEqual(steps.map(([, input]) => [undefined, input]));
    expect(readFileSync(join(out, "handoff.md"), "utf8")).toContain("| sight.mcworld | 7 | 3（je2be:interaction 1、armor_stand 1、glass 1） | 6 | 4（je2be:mannequin 2、glass 2） | 3 |");
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 600_000);
