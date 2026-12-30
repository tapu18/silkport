import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { deserializeStorage, nbt, nbtToPlain, writeNbt, type NbtTag } from "@je2be/core";
import { collectInitialBossbars } from "./initial-bossbars.ts";
import { writeInitPack } from "./init-pack-writer.ts";
import { JavaWorld } from "./java-world.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const MODERN = "data/minecraft/custom_boss_events.dat";
function world(level: Record<string, NbtTag>, modern?: Record<string, NbtTag> | string): JavaWorld {
  const dir = mkdtempSync(join(tmpdir(), "je2be-bossbars-test-"));
  dirs.push(dir);
  const file = (root: Record<string, NbtTag>) => gzipSync(writeNbt({ name: "", tag: nbt.compound(root) }, "java"));
  writeFileSync(join(dir, "level.dat"), file({ Data: nbt.compound(level) }));
  if (modern) {
    mkdirSync(dirname(join(dir, MODERN)), { recursive: true });
    writeFileSync(join(dir, MODERN), typeof modern === "string" ? modern : file({ data: nbt.compound(modern) }));
  }
  return new JavaWorld(dir);
}
const read = (from: JavaWorld) => {
  const { bossbars, report } = collectInitialBossbars(from);
  return { bars: Object.fromEntries(bossbars.map(([id, bar]) => [id, nbtToPlain(deserializeStorage(bar))])), report };
};
const uuid: NbtTag = { type: "intArray", value: Int32Array.of(1, 2, 3, 4) };
const plain = { Value: 0, Max: 100, Visible: 0, Color: "white", Overlay: "progress", Players: [] };

// The files that Java itself saved are read in packages/bridge/src/saved-data.data.test.ts.
describe("保存済みボスバー（#657）", () => {
  it("旧版の level.dat から、JSON の名前をランタイムの形にして読み、登録プレイヤーは人数だけ残す", () => {
    const old = world({ DataVersion: nbt.int(4189), CustomBossEvents: nbt.compound({
      "a:b": nbt.compound({ Name: nbt.string('{"color":"red","text":"Boss"}'), Value: nbt.int(3), Max: nbt.int(9), Visible: nbt.byte(1), Color: nbt.string("blue"), Overlay: nbt.string("notched_20"),
        DarkenScreen: nbt.byte(0), Players: nbt.list("intArray", [uuid]) }),
      "a:c": nbt.compound({ Name: nbt.string('{"text":"x"}') }),
    }) });
    expect(read(old)).toEqual({
      bars: { "a:b": { Name: { color: "red", text: "Boss" }, Value: 3, Max: 9, Visible: 1, Color: "blue", Overlay: "notched_20", Players: [] }, "a:c": { ...plain, Name: "x" } },
      report: { source: "level.dat Data.CustomBossEvents", restored: [{ id: "a:b", players: 1 }, { id: "a:c", players: 0 }], errors: [] },
    });
  });

  it("1.21.5 以降の名前は NBT のまま読み、26.x の専用ファイルを level.dat より優先する", () => {
    const bar = (name: string) => ({ "a:b": nbt.compound({ Name: nbt.string(name) }) });
    expect(read(world({ DataVersion: nbt.int(4325), CustomBossEvents: nbt.compound(bar('"quoted"')) })).bars).toEqual({ "a:b": { ...plain, Name: '"quoted"' } });
    expect(read(world({ DataVersion: nbt.int(5023), CustomBossEvents: nbt.compound(bar("old")) }, bar("new"))))
      .toMatchObject({ bars: { "a:b": { Name: "new" } }, report: { source: MODERN } });
  });

  it("保存がないか空なら何も報告せず、読めない値は理由を残してほかを移す", () => {
    expect(read(world({ DataVersion: nbt.int(4325) }))).toEqual({ bars: {}, report: undefined });
    expect(read(world({ DataVersion: nbt.int(4325), CustomBossEvents: nbt.compound({}) }))).toEqual({ bars: {}, report: undefined });
    const mixed = read(world({ DataVersion: nbt.int(4189), CustomBossEvents: nbt.compound({
      "a:json": nbt.compound({ Name: nbt.string("{broken") }), "a:none": nbt.compound({}), "a:type": nbt.string("x"),
      "a:color": nbt.compound({ Name: nbt.string('"x"'), Color: nbt.string("black") }), "a:ok": nbt.compound({ Name: nbt.string('"x"') }),
    }) }));
    expect(Object.keys(mixed.bars)).toEqual(["a:ok"]);
    expect(mixed.report!.errors.map(({ id }) => id)).toEqual(["a:json", "a:none", "a:type", "a:color"]);
    const broken = world({ DataVersion: nbt.int(5023) }, "bad");
    expect(read(broken)).toMatchObject({ bars: {}, report: { restored: [], errors: [{ reason: expect.stringContaining("custom_boss_events.dat を展開できません") }] } });
    expect(JSON.stringify(read(broken))).not.toContain(broken.dir);
  });

  it("初期化パックの data.js に入れ、1 本もなければ書かない", () => {
    const script = (from: JavaWorld) => {
      writeInitPack(from.dir, { bossbars: collectInitialBossbars(from).bossbars });
      return readFileSync(join(from.dir, "behavior_packs/je2be_init/scripts/data.js"), "utf8");
    };
    expect(script(world({ DataVersion: nbt.int(5023) }, { "a:b": nbt.compound({ Name: nbt.string("x") }) }))).toMatch(/^export const bossbars = \[\["a:b",/m);
    expect(script(world({ DataVersion: nbt.int(5023) }))).not.toContain("bossbars");
  });
});
