import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { nbt, paletteEntry, writeNbt, type NbtCompound, type NbtTag } from "@je2be/core";
import { raisedSpawnHeight } from "./initial-spawn.ts";
import { collectInitialWorldSettings } from "./initial-world-settings.ts";

const record = JSON.parse(readFileSync(new URL("./initial-spawn.java.json", import.meta.url), "utf8")) as Record<string, { blocks: Record<string, string>; adventure: number }>;
/** 固体とぶつからないので、Java の高さにかかわらず変えない列 */
const UNCHANGED = ["air_on_floor", "air_above_floor", "trapdoor_head", "hanging_sign_head", "grass", "sign", "waterlogged_sign", "door", "snow", "powder_snow", "water", "lava"];

it.each(Object.entries(record))("%s: 固体の中なら Java で立つ高さ、そうでなければ変えない", (name, { blocks, adventure }) => {
  const raised = raisedSpawnHeight(0, y => blocks[y] === undefined ? undefined : paletteEntry(nbt.string(`minecraft:${blocks[y]}`)));
  expect(raised).toBe(UNCHANGED.includes(name) ? undefined : adventure);
});

function world(level: Record<string, NbtTag>, floor: number): string {
  const dir = mkdtempSync(join(tmpdir(), "je2be-initial-spawn-test-"));
  writeFileSync(join(dir, "level.dat"), gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: nbt.compound(level) }) }, "java")));
  // 高さ floor の 1 段だけが石のチャンク（4 ビット × 16 個の long が 16 行で 1 段）
  const data = new BigInt64Array(256).fill(0n);
  data.fill(BigInt.asIntN(64, 0x1111111111111111n), (floor & 15) * 16, (floor & 15) * 16 + 16);
  const block = (name: string): NbtCompound => nbt.compound({ Name: nbt.string(name) });
  const chunk = nbt.compound({ sections: nbt.list("compound", [nbt.compound({
    Y: nbt.byte(Math.floor(floor / 16)),
    block_states: nbt.compound({ palette: nbt.list("compound", [block("minecraft:air"), block("minecraft:stone")]), data: { type: "longArray", value: data } }),
  })]) });
  const payload = writeNbt({ name: "", tag: chunk }, "java"), region = Buffer.alloc(3 * 4096);
  region.writeUInt32BE(2 * 256 + 1, 0);
  region.writeUInt32BE(payload.length + 1, 8192);
  region[8196] = 3; // uncompressed NBT
  region.set(payload, 8197);
  mkdirSync(join(dir, "region"));
  writeFileSync(join(dir, "region", "r.0.0.mca"), region);
  return dir;
}
const legacy = (y: number) => ({ SpawnX: nbt.int(5), SpawnY: nbt.int(y), SpawnZ: nbt.int(6) });
const modern = (y: number, dimension = "minecraft:overworld") => ({
  spawn: nbt.compound({ dimension: nbt.string(dimension), pos: { type: "intArray", value: Int32Array.of(5, y, 6) } }),
});

it.each<[string, Record<string, NbtTag>, number | undefined]>([
  ["SpawnY が床の中", legacy(-20), -19],
  ["spawn.pos が床の中", modern(-20), -19],
  ["床の上", legacy(-19), undefined],
  ["空中", modern(-10), undefined],
  ["チャンクがない場所", { ...legacy(-20), SpawnX: nbt.int(500) }, undefined],
  ["ほかのディメンション", modern(-20, "minecraft:the_nether"), undefined],
  ["保存値がない", {}, undefined],
])("level.dat の初期スポーン: %s", (name, level, y) => {
  const dir = world(level, -20);
  try {
    const { settings, raisedSpawn, foreignSpawn } = collectInitialWorldSettings(dir);
    expect(settings.get("SpawnY")).toEqual(y === undefined ? undefined : nbt.int(y));
    expect(raisedSpawn?.y).toBe(y);
    expect(foreignSpawn).toEqual(name === "ほかのディメンション"
      ? { source: "level.dat Data.spawn.dimension", dimension: "minecraft:the_nether", pos: [5, -20, 6] } : undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
