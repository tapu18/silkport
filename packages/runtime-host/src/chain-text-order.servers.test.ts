import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, paths, rewriteResources } from "@je2be/bridge";
import { nbtToPlain, readNbt, type NbtCompound } from "@je2be/core";
import { convertWorld, INIT_LOG_MARK } from "@je2be/converter";
import { startScenarioJava } from "../../bridge/src/scenario/datapack.ts";
import { javaAction, javaTicks } from "../../bridge/src/scenario/run.ts";
import { delegatedText, javaRuns } from "../../bridge/src/scenario/runtime-host/text-nbt.ts";
import type { ScenarioCommandBlock } from "../../bridge/src/scenario/types.ts";
import { withBot } from "../../../poc/tellraw-click/java-client.ts";

// #2058: a repeater that runs behind the command blocks of the tick shows a text, and a repeater that Java runs after it
// changes what the text reads. The text has to show the value from before the change.
// BE has no API that reads what a client shows, so the values are read in BDS when the runtime hands the text over.
const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const stand = "@e[type=minecraft:armor_stand,tag=cs_named]";
const cases: [name: string, component: object, change: string][] = [
  ["score", {score: {name: "#value", objective: "shown"}}, "scoreboard players set #value shown 2"],
  ["storage", {nbt: "value", storage: "cs:text"}, "data modify storage cs:text value set value \"2\""],
  ["selector", {selector: stand}, "tag @e[type=minecraft:armor_stand] add cs_named"],
];
const y = -58, go = "if entity @e[type=minecraft:minecart]", nobody = "kill @e[type=minecraft:armor_stand,tag=cs_nobody]";
const lane = (x: number, commands: string[]): ScenarioCommandBlock[] => commands.map((command, i) =>
  ({pos: [x, y, 2 + i], kind: i ? "chain" : "repeat", facing: "south", alwaysActive: true, command}));
// The last lane opens the gate after the others, so the next tick is the first one for both repeaters of each pair.
const blocks = [
  ...cases.flatMap(([name, component, change], i) => [
    ...lane(2 + 4 * i, [
      `execute store success score #killed_${name} late run ${nobody}`,
      `execute ${go} unless score #${name} late matches 1 run tellraw @a ${JSON.stringify([`${name}:`, component])}`,
      `execute ${go} run scoreboard players set #${name} late 1`,
    ]),
    ...lane(4 + 4 * i, [`execute ${go} run ${change}`]),
  ]),
  ...lane(14, [
    `execute store success score #killed_gate late run ${nobody}`,
    `execute if block 32 ${y} 30 minecraft:stone unless entity @e[type=minecraft:minecart] run summon minecraft:minecart 30.5 ${y} 30.5`,
  ]),
];
const setup = ["gamerule spawn_mobs false", "scoreboard objectives add late dummy", "scoreboard objectives add shown dummy", "scoreboard players set #value shown 1",
  "data modify storage cs:text value set value \"1\"", `summon minecraft:armor_stand 24.5 ${y} 20.5 {NoGravity:1b,CustomName:"Stand"}`];
const open = `setblock 32 ${y} 30 minecraft:stone`;
const received = (data: Buffer) => nbtToPlain((readNbt(Buffer.concat([Buffer.from([10, 0, 0]), data.subarray(0, 1), Buffer.alloc(2), data.subarray(1), Buffer.alloc(1)]), "java").tag as NbtCompound).value.get("")!);

/** Wrap the delegation of the converted pack: log each text with its scores and selectors read at that moment. */
function logTexts(pack: string): void {
  const file = join(pack, "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8")) as {modules: {type: string; entry: string}[]};
  const script = manifest.modules.find(({type}) => type === "script")!;
  writeFileSync(join(pack, "scripts/log-texts.js"), `
import { world } from "@minecraft/server";
import { RuntimeSession } from "./main.js";
const delegate = RuntimeSession.prototype.native;
RuntimeSession.prototype.native = function(context, command) {
  if (command.command.startsWith("tellraw ")) {
    const read = {};
    for (const {score, selector} of JSON.parse(command.command.slice(command.command.indexOf("{"))).rawtext) {
      if (score) read[score.name] = String(world.scoreboard.getObjective(score.objective)?.getScore(score.name));
      if (selector) read[selector] = world.getDimension("overworld").runCommand("execute if entity " + selector).successCount ? "Stand" : "";
    }
    console.warn("SHOWN_TEXT " + JSON.stringify([command.command, read]));
  }
  return delegate.call(this, context, command);
};
`);
  writeFileSync(join(pack, "scripts/log-texts.entry.js"), `import "./log-texts.js";\nimport ${JSON.stringify(`./${script.entry.slice("scripts/".length)}`)};\n`);
  script.entry = "scripts/log-texts.entry.js";
  writeFileSync(file, JSON.stringify(manifest));
}

it("shows what a text reads before a later chain of the same tick changes it", async () => {
  const work = mkdtempSync(join(tmpdir(), "je2be-chain-text-"));
  try {
    const java = await startScenarioJava(undefined);
    let expected: string[];
    try {
      const log: string[] = [];
      await java.exec("tick freeze");
      for (const run of setup) await javaAction(java, {run}, log);
      await javaAction(java, {commandBlocks: blocks}, log);
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "java"), {recursive: true});
      expected = await withBot(java, "TextBot", undefined, async client => {
        const texts = () => client.messages.map(message => javaRuns(received(message.subarray(0, -1))).map(([text]) => text).join(""))
          .filter(text => cases.some(([name]) => text.startsWith(`${name}:`)));
        await java.exec(open);
        await javaTicks(java, 5);
        await expect.poll(() => texts().length).toBe(cases.length);
        return texts().sort();
      });
    } finally { await java.stop(); }
    expect(expected).toEqual(["score:1", "selector:", 'storage:"1"']);

    const world = join(work, "bedrock");
    const report = convertWorld(join(work, "java"), world, {java: paths.java, chunkerJar, rewrite: await rewriteResources()});
    logTexts(join(world, "behavior_packs", "je2be_init"));
    const bds = await BedrockServer.start({world, worldSettings: "preserve"});
    const shown: string[] = [];
    try {
      await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
      await bds.exec("tickingarea add 0 0 0 63 0 63 texts true");
      await new Promise(resolve => setTimeout(resolve, 2000));
      await bds.exec(open);
      await bds.waitForLog(line => {
        const at = line.indexOf("SHOWN_TEXT ");
        if (at >= 0) {
          const [command, read] = JSON.parse(line.slice(at + 11)) as [string, Record<string, string>];
          const parts = delegatedText(command).rawtext as {text?: string; score?: {name: string}; selector?: string}[];
          shown.push(parts.map(({text, score, selector}) => text ?? read[score?.name ?? selector!]).join("").replace(/§./g, ""));
        }
        return shown.length === cases.length;
      }, 30_000, "texts");
    } finally { await bds.stop(); }
    console.log(JSON.stringify({expected, shown, hazards: report.commands!.hazards.map(({kind, state}) => [kind, state])}));
    expect(shown.sort()).toEqual(expected);
    expect(report.commands!.hazards).toEqual([]);
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 600_000);
