// #2051: Java の 4 種のハイトマップが、どのブロックの状態を一番上と数えるかを、全ブロックの全状態で記録する。
// JE2BE_HEIGHTMAPS_RECORD=1 で results.java.json を書き直す。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { paths } from "../../packages/bridge/src/paths.ts";
import { loadScenarioDatapack, startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { heightmaps, summarize } from "./summary.ts";

const file = new URL("./results.java.json", import.meta.url);
type Report = Record<string, { states: { properties?: Record<string, string> }[] }>;

it("records which block states each Java heightmap counts", async () => {
  const report = JSON.parse(readFileSync(join(dirname(paths.commandsReport), "blocks.json"), "utf8")) as Report;
  const states = Object.entries(report).flatMap(([id, { states }]) => states.map(({ properties = {} }) => ({ id: id.replace("minecraft:", ""), properties })));
  // 平らな地面の上空の同じ所に 1 状態ずつ置く。数えられれば高さの 2 つ下は空気、数えられなければ土になる。結果は状態ごとのビットで、16 は置けたこと。
  const lines = states.flatMap(({ id, properties }, i) => {
    const block = `${id}[${Object.entries(properties).map(([key, value]) => `${key}=${value}`).join(",")}]`;
    return [
      "scoreboard players set #bits s 0",
      `setblock 24 -50 24 ${block} strict`,
      `execute if block 24 -50 24 ${block} run scoreboard players add #bits s 16`,
      ...heightmaps.map((name, bit) => `execute positioned 24 0 24 positioned over ${name} if block ~ ~-2 ~ air run scoreboard players add #bits s ${1 << bit}`),
      `execute store result storage s:r v${Math.floor(i / 400)}.s${i} int 1 run scoreboard players get #bits s`,
    ];
  });
  const functions: Record<string, string[]> = {};
  const size = 7 * 1000;
  for (let part = 0; part * size < lines.length; part++) functions[`s:p${part}`] = lines.slice(part * size, (part + 1) * size);
  const datapack = { functions };
  const java = await startScenarioJava(datapack);
  const bits: number[] = [];
  try {
    await loadScenarioDatapack(java, datapack, []);
    await java.exec("forceload add 0 0 63 63");
    await java.exec("scoreboard objectives add s dummy");
    for (const name of Object.keys(functions)) await java.exec(`function ${name}`);
    for (let chunk = 0; chunk * 400 < states.length; chunk++) {
      for (const [, index, value] of (await java.exec(`data get storage s:r v${chunk}`)).matchAll(/s(\d+): (\d+)/g)) bits[Number(index)] = Number(value);
    }
  } finally { await java.stop(); }
  expect(bits.filter(value => value !== undefined)).toHaveLength(states.length);
  const result = summarize(states.map((state, i) => ({ ...state, bits: bits[i]! })));
  if (process.env.JE2BE_HEIGHTMAPS_RECORD) writeFileSync(file, `{\n${Object.entries(result).map(([key, found]) => ` ${JSON.stringify(key)}: ${JSON.stringify(found)}`).join(",\n")}\n}\n`);
  expect(result).toEqual(JSON.parse(readFileSync(file, "utf8")));
}, 240_000);
