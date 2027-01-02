// #2054: with which actions Java counts minecraft.used, for every item. JE2BE_RECORD=1 writes java.json again.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { withBot } from "../tellraw-click/java-client.ts";
import { paths } from "../../packages/bridge/src/paths.ts";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { actFunctions, javaActor } from "./java-act.ts";
import { general, places, special, type Trial } from "./trials.ts";

const golden = new URL("java.json", import.meta.url);
const bot = "UsedProbe";
const short = (id: string) => id.replace("minecraft:", "");
const report = (name: string) => JSON.parse(readFileSync(join(dirname(paths.commandsReport), name), "utf8"));
const items = Object.keys(report("registries.json")["minecraft:item"].entries).map(short).filter(id => id !== "air").sort();
const consumables = items.filter(id => report(`minecraft/components/item/${id}.json`).components["minecraft:consumable"]);
/** For work on some trials of `special`: only these, by name. */
const only = process.env.JE2BE_USED_TRIALS?.split(",");

it("knows with which actions Java counts each used item (#2054)", async () => {
  const objective = (id: string) => `u${items.indexOf(id)}`;
  const datapack = {functions: {
    "probe:init": items.map(id => `scoreboard objectives add ${objective(id)} minecraft.used:minecraft.${id}`),
    ...actFunctions(bot),
  }};
  const java = await startScenarioJava(datapack);
  /** The items that each action counted. */
  const result: Record<string, string[]> = {};
  try {
    const run = (command: string) => java.exec(command);
    await loadScenarioDatapack(java, datapack, []);
    await run("function probe:init");
    await withBot(java, bot, undefined, async client => {
      const act = await javaActor(java, client, bot, consumables);
      const measure = async (name: string, trial: Trial, tried: readonly string[]) => {
        result[name] = [];
        for (const id of tried) {
          await act(id, trial, () => run(`scoreboard players reset ${bot}`));
          const count = Number(/ has (-?\d+) /.exec(await run(`scoreboard players get ${bot} ${objective(id)}`))?.[1] ?? 0);
          if (count) result[name]!.push(id + (count > 1 ? `*${count}` : ""));
        }
        console.log(`USED ${name} ${result[name]!.length}/${tried.length} ${tried.length < 60 ? result[name]!.join(" ") : ""}`);
      };
      if (!only) {
        for (const [name, trial] of Object.entries(general)) await measure(name, trial, items);
        const counted = () => new Set(["on_stone", "on_grass", ...Object.keys(places)].flatMap(name => result[name] ?? []));
        for (const [name, trial] of Object.entries(places)) {
          const done = counted();
          await measure(name, trial, items.filter(id => !done.has(id)));
        }
      }
      for (const [name, trial] of Object.entries(special(items, consumables))) if (!only || only.includes(name)) await measure(name, trial, trial.items!);
      // #2219: a pearl that lands before the next item must not kill the bot whom the totem has just saved.
      const {totem, egg_block} = special(items, consumables), nothing = async () => {};
      const health = async () => Number(/: ([\d.]+)f/.exec(await run(`data get entity ${bot} Health`))![1]);
      await act("totem_of_undying", totem!, nothing);
      expect(await health()).toBeLessThanOrEqual(5);
      await act("ender_pearl", egg_block!, nothing);
      await expect.poll(health, {timeout: 5000}).toBe(15);
      await act("carrot_on_a_stick", egg_block!, nothing);
    });
  } finally { await java.stop(); }
  const recorded = () => JSON.parse(readFileSync(golden, "utf8")) as Record<string, string>;
  const actual = Object.fromEntries(Object.entries(result).map(([name, ids]) => [name, ids.join(" ")]));
  if (process.env.JE2BE_RECORD) writeFileSync(golden, JSON.stringify(only ? {...recorded(), ...actual} : actual, null, 2) + "\n");
  expect(only ? {...recorded(), ...actual} : actual).toEqual(recorded());
}, 900_000);
