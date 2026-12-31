// #1921: 飾り壺を空にする方法ごとに、BDS で残る中身・模様・水・上の松明を測り、results.bedrock.json に書く。
// 実機テストの時間の枠（#1215）のため、全件のテストには入れない。使い方: node poc/pot-empty/record.ts
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { BedrockServer } from "@je2be/bridge";
import { buildMcstructure, nbt } from "@je2be/core";
import { jsonLines, writeStructure } from "../../packages/bridge/src/poc-kit.ts";
import { acquireServerTestLock } from "../../packages/bridge/src/server-test-lock.ts";

const here = dirname(fileURLToPath(import.meta.url));
const apples = {item: nbt.compound({Count: nbt.byte(2), Damage: nbt.short(0), Name: nbt.string("minecraft:apple"), WasPickedUp: nbt.byte(0)})};
const sherds = {sherds: nbt.list("string", ["arms_up_pottery_sherd", "brick", "brick", "angler_pottery_sherd"].map(id => nbt.string(`minecraft:${id}`)))};
const pots = {empty: {}, full: apples, sherds, sherds_full: {...apples, ...sherds}};

const release = await acquireServerTestLock();
const pack = mkdtempSync(join(tmpdir(), "je2be-pot-empty-"));
try {
  cpSync(join(here, "pack"), pack, {recursive: true});
  for (const [name, data] of Object.entries(pots)) {
    writeStructure(pack, name, buildMcstructure({size: [1, 1, 1], blocks: [{pos: [0, 0, 0], name: "minecraft:decorated_pot", states: {direction: nbt.int(2)},
      blockEntity: nbt.compound({id: nbt.string("DecoratedPot"), isMovable: nbt.byte(1), ...data})}]}));
  }
  await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
  const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 63, 63]});
  try {
    bds.console("scriptevent probe:empty go");
    await bds.waitForLog(line => line.includes('POT_EMPTY {"way":"end"'), 60_000, "end");
    const results = jsonLines(bds.log, "POT_EMPTY").slice(0, -1);
    writeFileSync(join(here, "results.bedrock.json"), `[\n${results.map(row => "  " + JSON.stringify(row)).join(",\n")}\n]\n`);
  } finally { await bds.stop(); }
} finally {
  rmSync(pack, {recursive: true, force: true});
  release();
}
