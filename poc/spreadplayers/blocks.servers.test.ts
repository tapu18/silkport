// #1941: Java の spreadplayers が、どのブロックを足場・通り抜けられる場所とみなすかを、全ブロックの既定の状態で記録する。
// JE2BE_SPREADPLAYERS_RECORD=1 で results.blocks.java.json を書き直す。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { paths } from "../../packages/bridge/src/paths.ts";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";

const file = new URL("./results.blocks.java.json", import.meta.url);

/** `layer`：地面のすぐ上に 1 段。`ceiling`：地面の上を 1 マス空けて 1 段 */
const placements = { layer: -60, ceiling: -59 };

it("records what Java lands on", async () => {
  const ids = Object.keys(JSON.parse(readFileSync(join(dirname(paths.commandsReport), "blocks.json"), "utf8"))).map(id => id.replace("minecraft:", ""));
  const lines = ids.flatMap((id, i) => Object.entries(placements).flatMap(([name, y]) => {
    const at = `v${Math.floor(i / 100)}.${id}.${name}`;
    return [
      "fill 22 -60 22 26 -57 26 air strict", `fill 22 ${y} 22 26 ${y} 26 ${id} strict`, "tp @e[tag=spread] 4.5 100 4.5",
      `execute store success storage s:r ${at}.placed int 1 if block 24 ${y} 24 ${id}`,
      `execute store result storage s:r ${at}.ok int 1 run spreadplayers 24.5 24.5 0 1 false @e[tag=spread]`,
      `execute store result storage s:r ${at}.y int 1 run data get entity @e[tag=spread,limit=1] Pos[1]`,
    ];
  }));
  const datapack = { functions: { "s:run": [...lines, "fill 22 -60 22 26 -57 26 air strict"] } };
  const java = await startScenarioJava(datapack);
  const groups: Record<string, string[]> = {};
  try {
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("forceload add 0 0 63 63");
    await java.exec('summon marker 4.5 100 4.5 {Tags:["spread"]}');
    await java.exec("function s:run");
    for (let chunk = 0; chunk * 100 < ids.length; chunk++) {
      const text = await java.exec(`data get storage s:r v${chunk}`);
      for (const [, id, body] of text.matchAll(/(\w+): (\{layer: \{.*?\}, ceiling: \{.*?\}\}|\{ceiling: \{.*?\}, layer: \{.*?\}\})/g)) {
        const read = (name: string) => {
          const part = new RegExp(`${name}: \\{(.*?)\\}`).exec(body!)![1]!, value = (key: string) => Number(new RegExp(`${key}: (-?\\d+)`).exec(part)![1]);
          return !value("placed") ? "not placed" : value("ok") ? value("y") : "refused";
        };
        (groups[`layer ${read("layer")}, ceiling ${read("ceiling")}`] ??= []).push(id!);
      }
    }
  } finally { await java.stop(); }
  expect(Object.values(groups).flat()).toHaveLength(ids.length);
  const result = Object.fromEntries(Object.entries(groups).sort().map(([key, found]) => [key, found.sort()]));
  if (process.env.JE2BE_SPREADPLAYERS_RECORD) writeFileSync(file, `{\n${Object.entries(result).map(([key, found]) => ` ${JSON.stringify(key)}: ${JSON.stringify(found)}`).join(",\n")}\n}\n`);
  expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
}, 120_000);
