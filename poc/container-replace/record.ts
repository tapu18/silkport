// #957: 中身入りの容器に同じ状態のブロックを重ねる操作ごとに、BDS で中身が残るかを測り、results.bedrock.json に書く。
// 実機テストの時間の枠のため、全件のテストには入れない。使い方: node poc/container-replace/record.ts
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { BedrockServer } from "@je2be/bridge";
import { buildMcstructure, commandBlock } from "@je2be/core";
import { jsonLines, writeStructure } from "../../packages/bridge/src/poc-kit.ts";
import { acquireServerTestLock } from "../../packages/bridge/src/server-test-lock.ts";

const here = dirname(fileURLToPath(import.meta.url));
const barrel = 'barrel ["facing_direction"=1,"open_bit"=false]';
/** 位置 8 80 8 の中身入りの樽に、12 80 8 のコマンドブロックが実行するコマンド */
const commands = [
  `setblock 8 80 8 ${barrel}`,
  `execute unless block 8 80 8 ${barrel} run setblock 8 80 8 ${barrel}`,
  `fill 7 80 8 9 80 8 ${barrel}`,
];

const release = await acquireServerTestLock();
const pack = mkdtempSync(join(tmpdir(), "je2be-container-replace-"));
try {
  cpSync(join(here, "pack"), pack, {recursive: true});
  for (const [index, command] of commands.entries()) {
    writeStructure(pack, `cb_${index}`, buildMcstructure({size: [1, 1, 1], blocks: [commandBlock({pos: [0, 0, 0], kind: "impulse", command, facing: 1, alwaysActive: true})]}));
  }
  await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
  const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 63, 63]});
  try {
    bds.console("scriptevent probe:containers go");
    await bds.waitForLog(line => line.includes('CONTAINER_REPLACE {"name":"end"'), 60_000, "end");
    const results = jsonLines(bds.log, "CONTAINER_REPLACE").slice(0, -1)
      .map(({name, ...row}) => ({name: /^command block (\d)$/.exec(String(name)) ? `command block: ${commands[Number(String(name).at(-1))]}` : name, ...row}));
    writeFileSync(join(here, "results.bedrock.json"), `[\n${results.map(row => "  " + JSON.stringify(row)).join(",\n")}\n]\n`);
  } finally { await bds.stop(); }
} finally {
  rmSync(pack, {recursive: true, force: true});
  release();
}
