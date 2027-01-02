// #2280: 中身を読む Script API のない容器の複製を壊したときに落ちるものを BDS で測り、results.bedrock.json に書く。
// 実機テストの時間の枠（#1215）のため、全件のテストには入れない。使い方: node poc/container-copy-drops/record.ts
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
const stack = (slot: number, name: string, count: number, display?: string) => nbt.compound({Slot: nbt.byte(slot), Count: nbt.byte(count), Damage: nbt.short(0), Name: nbt.string(`minecraft:${name}`), WasPickedUp: nbt.byte(0),
  ...(display ? {tag: nbt.compound({display: nbt.compound({Name: nbt.string(display)})})} : {})});
/** 中身が読み込まれたことは、結果の original で確かめる */
const blocks = {
  crafter: {name: "minecraft:crafter", id: "Crafter", states: {}, items: [stack(0, "apple", 5, "Named"), stack(1, "stick", 40)]},
  shelf: {name: "minecraft:oak_shelf", id: "Shelf", states: {}, items: [stack(0, "apple", 5, "Named")]},
  bookshelf: {name: "minecraft:chiseled_bookshelf", id: "ChiseledBookshelf", states: {books_stored: nbt.int(1), direction: nbt.int(2)}, items: [stack(0, "book", 1, "Named")]},
};

const release = await acquireServerTestLock();
const pack = mkdtempSync(join(tmpdir(), "je2be-container-copy-drops-"));
try {
  cpSync(join(here, "pack"), pack, {recursive: true});
  for (const [name, block] of Object.entries(blocks)) {
    writeStructure(pack, name, buildMcstructure({size: [1, 1, 1], blocks: [{pos: [0, 0, 0], name: block.name, states: block.states,
      blockEntity: nbt.compound({id: nbt.string(block.id), isMovable: nbt.byte(1), Items: nbt.list("compound", block.items)})}]}));
  }
  await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
  const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, 63, 63]});
  try {
    bds.console("scriptevent probe:copy go");
    await bds.waitForLog(line => line.includes('COPY_DROPS {"name":"end"'), 60_000, "end");
    const results = jsonLines(bds.log, "COPY_DROPS").slice(0, -1);
    writeFileSync(join(here, "results.bedrock.json"), `[\n${results.map(row => "  " + JSON.stringify(row)).join(",\n")}\n]\n`);
  } finally { await bds.stop(); }
} finally {
  rmSync(pack, {recursive: true, force: true});
  release();
}
