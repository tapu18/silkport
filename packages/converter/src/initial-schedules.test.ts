import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { functionExecutors, loadDatapacks, nbt, RuntimeState, writeNbt, type Datapacks, type NbtTag } from "@je2be/core";
import { collectInitialSchedules, scheduledCalls, uncallableSchedules } from "./initial-schedules.ts";
import { writeInitPack } from "./init-pack-writer.ts";
import { JavaWorld } from "./java-world.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const MODERN = "data/minecraft/scheduled_events.dat";
const long = (value: number): NbtTag => ({ type: "long", value: BigInt(value) });
const oldEvent = (name: string, trigger: number, type = "minecraft:function"): NbtTag => nbt.compound({ Name: nbt.string(name), TriggerTime: long(trigger),
  Callback: nbt.compound({ Type: nbt.string(type), Name: nbt.string(name.replace("#", "")) }) });
const newEvent = (id: string, trigger: number, type = "minecraft:function"): NbtTag => nbt.compound({ id: nbt.string(id), trigger_time: long(trigger),
  callback: nbt.compound({ type: nbt.string(type), id: nbt.string(id.replace("#", "")) }) });

function world(level: Record<string, NbtTag>, modern?: NbtTag[] | string): JavaWorld {
  const dir = mkdtempSync(join(tmpdir(), "je2be-schedules-test-"));
  dirs.push(dir);
  const file = (root: Record<string, NbtTag>) => gzipSync(writeNbt({ name: "", tag: nbt.compound(root) }, "java"));
  writeFileSync(join(dir, "level.dat"), file({ Data: nbt.compound(level) }));
  if (modern) {
    mkdirSync(dirname(join(dir, MODERN)), { recursive: true });
    writeFileSync(join(dir, MODERN), typeof modern === "string" ? modern : file({ data: nbt.compound({ events: nbt.list("compound", modern) }) }));
  }
  return new JavaWorld(dir);
}

// The files that Java itself saved are read in packages/bridge/src/saved-data.data.test.ts.
describe("保存済みの schedule の予約（#1830）", () => {
  it("旧版の level.dat と 26.1 以降の専用ファイルを、残りの tick にして保存順に読む", () => {
    const expected = [["a:z", 5], ["#a:tag", 5], ["a:z", 40]];
    expect(collectInitialSchedules(world({ Time: long(100), ScheduledEvents: nbt.list("compound", [oldEvent("a:z", 105), oldEvent("#a:tag", 105, "minecraft:function_tag"), oldEvent("a:z", 140)]) })))
      .toEqual({ schedules: expected, report: { source: "level.dat Data.ScheduledEvents", restored: 3, uncallable: [], errors: [] } });
    expect(collectInitialSchedules(world({ Time: long(100), ScheduledEvents: nbt.list("compound", [oldEvent("a:old", 105)]) },
      [newEvent("a:z", 105), newEvent("#a:tag", 105, "minecraft:function_tag"), newEvent("a:z", 140)])))
      .toEqual({ schedules: expected, report: { source: MODERN, restored: 3, uncallable: [], errors: [] } });
  });

  it("保存がないか空なら何も報告せず、読めない予約は理由を残してほかを移す", () => {
    expect(collectInitialSchedules(world({ Time: long(1) }))).toEqual({ schedules: [] });
    expect(collectInitialSchedules(world({ Time: long(1) }, []))).toEqual({ schedules: [] });
    const mixed = collectInitialSchedules(world({ Time: long(100) }, [newEvent("a:past", 90), newEvent("a:past", 95), newEvent("a:type", 105, "other:thing"), newEvent("A:B", 105),
      nbt.compound({ id: nbt.string("a:time"), callback: nbt.compound({ type: nbt.string("minecraft:function"), id: nbt.string("a:time") }) }), nbt.compound({}), newEvent("a:ok", 101)]));
    expect(mixed.schedules).toEqual([["a:past", 1], ["a:ok", 1]]);
    expect(mixed.report!.errors.map(({ target }) => target)).toEqual(["a:past", "a:type", "A:B", "a:time", undefined]);
    expect(collectInitialSchedules(world({}, [newEvent("a:b", 5)]))).toMatchObject({ schedules: [], report: { restored: 0, errors: [{ target: "a:b" }] } });
    const broken = world({ Time: long(1) }, "bad"), result = collectInitialSchedules(broken);
    expect(result).toMatchObject({ schedules: [], report: { restored: 0, errors: [{ reason: expect.stringContaining("scheduled_events.dat を展開できません") }] } });
    expect(JSON.stringify(result)).not.toContain(broken.dir);
  });

  it("変換後のパックにない関数・関数タグを、変換器が省いたものと分けて返す", () => {
    const datapacks: Datapacks = { schemaVersion: 1, packs: [{ functions: { "a:b": [] }, tags: { "a:t": { values: ["a:b"] } } }] };
    expect(uncallableSchedules([["a:b", 1], ["#a:t", 2], ["#a:b", 3], ["a:t", 4]], datapacks, new Set(["a:t"])))
      .toEqual([{ target: "#a:b", ticks: 3, omitted: false }, { target: "a:t", ticks: 4, omitted: true }]);
  });

  it("予約だけが呼ぶ関数を、実行者のいない呼び出しとして数える", () => {
    const state = new RuntimeState();
    loadDatapacks(state, { schemaVersion: 1, packs: [{ functions: { "a:b": [], "a:c": [] }, tags: { "a:t": { values: ["a:c"] } } }] });
    const roots = scheduledCalls([["a:b", 1], ["#a:t", 1]]).map(ir => ({ ir, kinds: 1 }));
    expect([...functionExecutors(state, [])].map(([, kinds]) => kinds)).toEqual([16, 16]);
    expect(Object.fromEntries(functionExecutors(state, roots))).toEqual({ "a:b": 1, "a:c": 1 });
  });

  it("初期化パックの data.js に入れ、1 件もなければ書かない", () => {
    const script = (from: JavaWorld) => {
      writeInitPack(from.dir, { schedules: collectInitialSchedules(from).schedules });
      return readFileSync(join(from.dir, "behavior_packs/je2be_init/scripts/data.js"), "utf8");
    };
    expect(script(world({ Time: long(100) }, [newEvent("a:b", 130)]))).toContain('export const schedules = [["a:b",30]];');
    expect(script(world({ Time: long(100) }))).not.toContain("schedules");
  });
});
