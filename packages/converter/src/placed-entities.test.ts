import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deserializeStorage, nbt, nbtToPlain, parseSnbt, writeNbt, type ItemMapping, type NbtCompound, type NbtTag } from "@je2be/core";
import { describe, expect, it } from "vitest";
import { editActors, encodeLog } from "./bedrock-db.ts";
import type { JavaWorld } from "./java-world.ts";
import { classifyReason, collectWarnings } from "./convert-report.ts";
import { selectScores } from "./convert.ts";
import { JAVA_DEFAULT_LOOKS, LEGACY_LOOKS } from "./java-entity-looks.ts";
import { collectPlacedEntities, keepFrames, restorePaintingTags } from "./placed-entities.ts";

const world = (entities: NbtCompound[]) => ({
  dimensions: () => ["minecraft:overworld"],
  *entities() { yield* entities; },
}) as unknown as JavaWorld;
const base = (id: string, extra: Record<string, NbtTag>) => nbt.compound({
  id: nbt.string(id), Pos: nbt.list("double", [1.5, -50, 2.5].map(nbt.double)), Rotation: nbt.list("float", [90, 10].map(nbt.float)),
  Motion: nbt.list("double", [0, 0, 0].map(nbt.double)), Air: nbt.short(300), OnGround: nbt.byte(1), Fire: nbt.short(0), ...extra,
});

describe("collectPlacedEntities: 表示エンティティ (#640)", () => {
  it("保存された 3 種を仮想 NBT 付きの代替エンティティとして再配置する", () => {
    const { entities, report } = collectPlacedEntities(world([
      base("minecraft:text_display", { UUID: { type: "intArray", value: Int32Array.from([1, 2, 3, 4]) } as NbtTag, Tags: nbt.list("string", [nbt.string("t")]), text: nbt.compound({ text: nbt.string("Hi") }), billboard: nbt.string("center") }),
      base("minecraft:item_display", { item: nbt.compound({ id: nbt.string("minecraft:diamond"), count: nbt.int(2) }), Silent: nbt.byte(1) }),
      // 1.20〜26.2 の保存形式
      base("minecraft:block_display", { block_state: nbt.compound({ Name: nbt.string("minecraft:oak_log"), Properties: nbt.compound({ axis: nbt.string("x") }) }) }),
    ]), false, 4903, []);
    expect(report.skipped).toEqual([]);
    expect(entities.map((e) => [e.type, e.pos, e.rot, e.tags, e.persistent])).toEqual([
      ["je2be:text_display", { x: 1.5, y: -50, z: 2.5 }, { x: 10, y: 90 }, ["t"], true],
      ["je2be:item_display", { x: 1.5, y: -50, z: 2.5 }, { x: 10, y: 90 }, [], true],
      ["je2be:block_display", { x: 1.5, y: -50, z: 2.5 }, { x: 10, y: 90 }, [], true],
    ]);
    expect(entities[0]!.uuid).toBe("00000001-0000-0002-0000-000300000004");
    const [text, item, block] = entities.map((e) => deserializeStorage(e.displayNbt!).value);
    expect(text!.get("billboard")).toEqual(nbt.string("center"));
    expect(text!.get("text")).toEqual(nbt.string("Hi"));
    expect(item!.get("item")).toEqual(nbt.compound({ id: nbt.string("minecraft:diamond"), count: nbt.int(2) }));
    expect(block!.get("block_state")).toEqual(nbt.compound({ id: nbt.string("minecraft:oak_log"), properties: nbt.compound({ axis: nbt.string("x") }) }));
    // 既定値の共通の値（Motion・Air 等）は出さない。
    expect(report.fields.map((f) => [f.type, f.field])).toEqual([
      ["minecraft:text_display", "display"], ["minecraft:item_display", "display"], ["minecraft:item_display", "Rotation"], ["minecraft:item_display", "Silent"],
      ["minecraft:block_display", "display"], ["minecraft:block_display", "display"], ["minecraft:block_display", "Rotation"],
    ]);
  });

  it("1.21.8 以前に保存されたブロック表示の chain を、今の名前にする (#1545)", () => {
    const { entities } = collectPlacedEntities(world([
      base("minecraft:block_display", { block_state: nbt.compound({ Name: nbt.string("minecraft:chain"), Properties: nbt.compound({ axis: nbt.string("x") }) }) }),
    ]), false, 3700, []);
    expect(deserializeStorage(entities[0]!.displayNbt!).value.get("block_state")).toEqual(nbt.compound({ id: nbt.string("minecraft:iron_chain"), properties: nbt.compound({ axis: nbt.string("x") }) }));
  });

  it("1.20.2 以前に保存された grass を今の名前にし、1.20.3 以降の値は直さない (#1667)", () => {
    const read = (dataVersion: number) => {
      const { entities } = collectPlacedEntities(world([
        base("minecraft:block_display", { block_state: nbt.compound({ Name: nbt.string("minecraft:grass") }) }),
        base("minecraft:marker", { data: nbt.compound({ Item: nbt.compound({ id: nbt.string("minecraft:grass") }) }) }),
      ]), false, dataVersion, []);
      return entities.map(entity => entity.displayNbt ?? entity.markerNbt).join();
    };
    expect(read(3578)).toContain("minecraft:short_grass");
    // The marker's data is the map's own.
    expect(read(3578)).toContain("minecraft:grass");
    expect(read(3698)).not.toContain("minecraft:short_grass");
  });

  it("1.20.1 以前に保存されたエフェクトを、今のキーの名前で報告する (#1668)", () => {
    const fields = (dataVersion: number) => collectPlacedEntities(world([
      base("minecraft:armor_stand", { ActiveEffects: nbt.list("compound", [nbt.compound({ Id: nbt.int(1) })]) }),
    ]), false, dataVersion, []).report.fields.map(({ field }) => field);
    expect(fields(3465)).toContain("active_effects");
    expect(fields(3578)).not.toContain("active_effects");
  });

  it("1.21.5 より前の JSON テキストを読み、読めない表示は理由付きでスキップする", () => {
    const { entities, report } = collectPlacedEntities(world([
      base("minecraft:text_display", { text: nbt.string('{"text":"Old"}') }),
      base("minecraft:text_display", { text: nbt.string('{"score":{"name":"@p","objective":"o"}}') }),
    ]), false, 3839, []);
    expect(entities).toHaveLength(1);
    expect(deserializeStorage(entities[0]!.displayNbt!).value.get("text")).toEqual(nbt.string("Old"));
    expect(report.skipped.map((s) => s.reason)).toEqual([expect.stringMatching(/^表示エンティティの NBT を読み取れない: /)]);
  });
});

it("物理のない種類だけ、保存された OnGround を渡す (#1481)", () => {
  const { entities } = collectPlacedEntities(world([
    ...["marker", "interaction", "text_display", "armor_stand"].map((type) => base(`minecraft:${type}`, {})),
    ...["marker", "interaction", "text_display"].map((type) => base(`minecraft:${type}`, { OnGround: nbt.byte(0) })),
  ]), false, 4903, []);
  expect(entities.map((e) => e.onGround)).toEqual([true, true, true, undefined, undefined, undefined, undefined]);
});

describe("collectPlacedEntities: 表示エンティティの乗客 (#1426)", () => {
  const uuid = (n: number) => ({ type: "intArray", value: Int32Array.from([0, 0, 0, n]) }) as NbtTag;
  const riders = (...passengers: NbtCompound[]) => ({ Passengers: nbt.list("compound", passengers) });
  const villager = (n: number, extra: Record<string, NbtTag> = {}) => base("minecraft:villager", { UUID: uuid(n), Tags: nbt.list("string", [nbt.string("r")]), ...extra });
  const passengerIssues = (entities: NbtCompound[], legacy = 3700) => collectPlacedEntities(world(entities), false, legacy, []);

  it("mob 1 体を、台の直後に台の UUID 付きで再配置する", () => {
    const { entities, report } = passengerIssues([base("minecraft:text_display", { UUID: uuid(1), ...riders(villager(2)) }), base("minecraft:pig", { UUID: uuid(3) })]);
    expect(entities.map(({ type, uuid, vehicle, tags }) => [type, uuid?.at(-1), vehicle?.at(-1), tags])).toEqual([
      ["je2be:text_display", "1", undefined, []], ["minecraft:villager_v2", "2", "1", ["r"]], ["minecraft:pig", "3", undefined, []],
    ]);
    expect(report.skipped).toEqual([]);
    expect(report.fields.map(({ field }) => field)).not.toContain("Passengers");
  });

  it("ほかの組み合わせは、乗客ごとに理由を付けてスキップする", () => {
    const display = (n: number, ...passengers: NbtCompound[]) => base("minecraft:text_display", { UUID: uuid(n), ...riders(...passengers) });
    for (const [entity, placed, skipped] of [
      [display(1, villager(2), villager(3)), 1, 2],
      [display(1, villager(2, riders(villager(3)))), 1, 2],
      [display(1, base("minecraft:item_display", { UUID: uuid(2) })), 1, 1],
      [base("minecraft:pig", { UUID: uuid(1), ...riders(villager(2)) }), 1, 1],
      [base("minecraft:text_display", { UUID: uuid(1), text: nbt.string('{"score":{"name":"@p","objective":"o"}}'), ...riders(villager(2)) }), 0, 2],
    ] as const) {
      const { entities, report } = passengerIssues([entity]);
      expect([entities.length, report.skipped.length]).toEqual([placed, skipped]);
      const codes = report.skipped.map(({ reason }) => classifyReason("entity", reason)?.code);
      expect(codes.filter((code) => code === "ENTITY_PASSENGER")).toHaveLength(placed ? skipped : skipped - 1);
    }
  });
});

describe("collectPlacedEntities: 種類の変換 (#636)", () => {
  it("コマンドと同じ対応表で BE の ID にし、召喚できない・対応のない種類は理由付きでスキップする", () => {
    const ids = ["evoker", "zombified_piglin", "tropical_fish", "wind_charge", "end_crystal", "villager", "zombie_villager", "pig", "marker", "interaction",
      "falling_block", "illusioner", "mannequin"];
    const { entities, report } = collectPlacedEntities(world(ids.map((id, i) =>
      base(`minecraft:${id}`, { UUID: { type: "intArray", value: Int32Array.from([0, 0, 0, i + 1]) } as NbtTag }))), false, 4903, []);
    expect(entities.map((e) => e.type)).toEqual([
      "minecraft:evocation_illager", "minecraft:zombie_pigman", "minecraft:tropicalfish", "minecraft:wind_charge_projectile", "minecraft:ender_crystal",
      "minecraft:villager_v2", "minecraft:zombie_villager_v2", "minecraft:pig", "je2be:marker", "je2be:interaction", "je2be:mannequin",
    ]);
    expect(report.scheduled).toBe(11);
    expect(report.skipped.map((s) => [s.type, s.reason])).toEqual([
      ["minecraft:falling_block", "BE で召喚できない種類 minecraft:falling_block"],
      ["minecraft:illusioner", "BE に対応する種類がない minecraft:illusioner"],
    ]);
  });
});

it("marker の名前を引き継ぎ、BE で表せない名前は理由付きで報告する (#990)", () => {
  const {entities, report} = collectPlacedEntities(world([
    base("minecraft:marker", {CustomName: nbt.compound({text: nbt.string("Named"), color: nbt.string("aqua")})}),
    base("minecraft:marker", {CustomName: nbt.compound({selector: nbt.string("@p")})}),
  ]), false, 5023, []);
  expect(entities.map(entity => entity.initialState?.name?.display)).toEqual(["§bNamed", undefined]);
  expect(report.fields).toEqual([expect.objectContaining({type: "minecraft:marker", field: "CustomName", reason: expect.stringContaining("static text component")})]);
});

it("装備に正規 ID と平坦化済み ID を使い、衝突する派生種と色付きベッドを報告する (#701)", () => {
  const rows = [
    ["stick", "stick", 0], ["debug_stick", "stick", 0],
    ["arrow", "arrow", 0], ["spectral_arrow", "arrow", 0], ["tipped_arrow", "arrow", 0],
    ["book", "book", 0], ["knowledge_book", "book", 0],
    ["birch_planks", "birch_planks", 2], ["red_concrete", "red_concrete", 14],
    ["white_bed", "bed", 0], ["red_bed", "bed", 14],
  ] as const;
  const id = (value: string) => "minecraft:" + value;
  const {entities, report} = collectPlacedEntities(world(rows.map(([java]) => base("minecraft:armor_stand", {
    equipment: nbt.compound({mainhand: nbt.compound({id: nbt.string(id(java)), count: nbt.int(1)})}),
  }))), false, 5023, rows.map(([java, bedrock, data]) => ({javaId: id(java), bedrockId: id(bedrock), data})));
  expect(entities.flatMap(entity => entity.equipment.map(item => item.type))).toEqual(
    ["stick", "arrow", "book", "birch_planks", "red_concrete"].map(id),
  );
  expect(report.fields).toEqual(["debug_stick", "spectral_arrow", "tipped_arrow", "knowledge_book", "white_bed", "red_bed"].map(item =>
    expect.objectContaining({field: "equipment.Mainhand", reason: expect.stringContaining(id(item))})));
});

describe("Chunker に渡した額縁・絵画 (#852)", () => {
  const entity = (snbt: string) => parseSnbt(snbt) as NbtCompound;
  const collect = (entities: string[], dataVersion = 5023) => {
    const placed = collectPlacedEntities(world(entities.map(entity)), false, dataVersion, []);
    const warnings = collectWarnings({
      scores: { objectives: 0, participants: 0, skipped: [] }, storage: { entries: 0, errors: [] }, entities: placed.report,
      datapacks: { functions: 0, omitted: [], nativeLines: { delegated: 0, undelegated: 0 }, diagnostics: [] },
    });
    return { ...placed, codes: warnings.map(warning => warning.code), warnings };
  };
  const stick = (components: string) => `Item:{id:"minecraft:stick",count:1,components:{${components}}}`;

  it("タグと絵画の名前を警告し、空のタグと引き継がれる値は警告しない", () => {
    const { report, codes } = collect([
      `{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],Tags:["a","b"]}`,
      `{id:"minecraft:glow_item_frame",Pos:[1.5d,2.5d,3.03125d],Tags:["a"],Invisible:1b}`,
      `{id:"minecraft:painting",Pos:[1.5d,2.5d,3.03125d],Tags:["a"],CustomName:"n",variant:"minecraft:kebab"}`,
      `{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],Tags:[],Fixed:0b,ItemRotation:3b,${stick(`"minecraft:damage":3`)}}`,
      `{id:"minecraft:painting",Pos:[1.5d,2.5d,3.03125d],variant:"minecraft:kebab"}`,
    ]);
    expect(report).toMatchObject({ scheduled: 0, skipped: [], chunker: 5, frameItems: { containers: 1, items: 1, issues: [] } });
    expect(report.fields.map(issue => [issue.type, issue.field])).toEqual([
      ["minecraft:glow_item_frame", "Invisible"],
      ["minecraft:painting", "Tags"], ["minecraft:painting", "CustomName"],
    ]);
    expect(codes).toEqual(["ENTITY_CHUNKER_FRAME_FIELD", "ENTITY_CHUNKER_TAGS", "ENTITY_CHUNKER_PAINTING_NAME"]);
  });

  it("額縁の中のアイテムで失われるデータを、額縁のブロックの座標で警告する", () => {
    const { report, frameRestores, codes, warnings } = collect([
      `{id:"minecraft:item_frame",Pos:[-1.5d,2.5d,-3.03125d],${stick(`"minecraft:custom_data":{a:1},"minecraft:custom_model_data":{floats:[1f]}`)}}`,
      `{id:"minecraft:glow_item_frame",Pos:[1.5d,2.5d,3.03125d],${stick(`"minecraft:can_break":[{blocks:"minecraft:dirt"},{blocks:"minecraft:stone"}]`)}}`,
      `{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],Item:{id:"minecraft:written_book",count:1,components:{"minecraft:written_book_content":{pages:[{raw:{text:"a",click_event:{action:"run_command",command:"x"}}}]}}}}`,
    ]);
    expect(report.fields).toEqual([]);
    expect(report.frameItems?.issues[0]).toEqual({ kind: "appearance", dimension: "minecraft:overworld", pos: [-2, 2, -4], container: "minecraft:item_frame",
      item: "minecraft:stick", fields: ["minecraft:custom_model_data"] });
    // The table without blocks restores no permission.
    expect(frameRestores.map(({ pos, slot, item }) => [pos, slot, [...item.components!.value.keys()]])).toEqual([[[-2, 2, -4], undefined, ["minecraft:custom_data", "minecraft:custom_model_data"]]]);
    expect(codes).toEqual(["ITEM_APPEARANCE_LOST", "ITEM_ADVENTURE_LOST", "ITEM_BOOK_CLICK_LOST"]);
    expect(warnings[0]).toMatchObject({ severity: "caution", where: "minecraft:overworld (-2, 2, -4) の minecraft:item_frame" });
    expect(collect([`{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],Item:{id:"minecraft:stick",Count:1b,tag:{key:1b,CustomPotionColor:1}}}`], 3700).codes).toEqual(["ITEM_DATA_LOST"]);
  });

  it("同じブロックに額縁が複数あるときは、どの中身が残るか分からないのでデータを補わない", () => {
    const key = `{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],${stick(`"minecraft:custom_data":{a:1}`)}}`;
    expect(collect([key])).toMatchObject({ frameRestores: [{ pos: [1, 2, 3] }], codes: [] });
    expect(collect([key, `{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.96875d]}`])).toMatchObject({ frameRestores: [], codes: ["ITEM_CUSTOM_DATA_LOST"] });
  });

  it("額縁・絵画の UUID のスコアは、Chunker に渡したためと分かる理由で省く", () => {
    const { entities, chunkerUuids } = collect([`{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],UUID:[I;1,2,3,4]}`]);
    const participants = ["00000001-0000-0002-0000-000300000004", "00000001-0000-0002-0000-000300000005"];
    const { skipped } = selectScores([{ objective: "o", criterion: "dummy", displayName: "o", scores: participants.map(participant => ({ participant, score: 1 })) } as never], entities, chunkerUuids);
    const codes = collectWarnings({
      scores: { objectives: 1, participants: 0, skipped }, storage: { entries: 0, errors: [] }, entities: { scheduled: 0, skipped: [], fields: [] },
      datapacks: { functions: 0, omitted: [], nativeLines: { delegated: 0, undelegated: 0 }, diagnostics: [] },
    }).map(warning => warning.code);
    expect(codes).toEqual(["SCORE_ENTITY_CHUNKER", "SCORE_ENTITY_MISSING"]);
  });
});

describe("保存済みの額縁のエンティティ (#1416)", () => {
  const collect = (frames: string[], dataVersion = 5023, items: ItemMapping[] = []) => collectPlacedEntities(world(frames.map(entity => parseSnbt(entity) as NbtCompound)), false, dataVersion, items);
  const uuid = "00000001-0000-0002-0000-000300000004";

  it("タグ・名前・スコアを持つ額縁だけにエンティティを付け、型だけで選ぶ行があれば全部に付ける", () => {
    const frames = [`Tags:["a"]`, `CustomName:"n"`, "UUID:[I;1,2,3,4]", "ItemRotation:1b"].map((data, i) => `{id:"minecraft:glow_item_frame",Pos:[${i}.5d,2.5d,3.03125d],Facing:3b,${data}}`);
    const kept = (sources: string[] = []) => {
      const placed = collect(frames);
      selectScores([{ objective: "o", criterion: "dummy", displayName: "o", scores: [{ participant: uuid, score: 7 }] } as never], placed.frames.map(({ entity }) => entity), placed.chunkerUuids);
      const entities = keepFrames(placed, [], sources);
      expect(placed.report.frames).toBe(entities.length);
      return entities;
    };
    expect(kept()).toMatchObject([
      { type: "je2be:glow_item_frame", tags: ["a"], savedFrame: { facing: 3 } }, { tags: [], initialState: { name: { display: "n" } } }, { uuid, scores: [["o", 7]] },
    ]);
    // Without its entity, players could change a fixed frame (#1848).
    const fixed = collect(["Fixed:1b", "Fixed:0b"].map((data, i) => `{id:"minecraft:item_frame",Pos:[${i}.5d,2.5d,3.03125d],Facing:3b,${data}}`));
    expect(keepFrames(fixed, []).map(({ savedFrame }) => savedFrame)).toEqual([{ facing: 3, fixed: true }]);
    expect(fixed.report.fields).toEqual([]);
    const all = kept(["kill @e[type=item_frame,distance=..3]"]);
    expect(all.map(({ savedFrame }) => savedFrame!.turned)).toEqual([undefined, undefined, undefined, 1]);
  });

  it("1.20.4 の tag と 1.20.5 以降の components を同じ形で渡す", () => {
    const items = [{ javaId: "minecraft:clock", bedrockId: "minecraft:clock" }] as ItemMapping[];
    const item = (data: string, version: number) => collect([`{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],Tags:["a"],Item:{id:"minecraft:clock",${data}}}`], version, items).frames[0]!.entity.savedFrame!.item!;
    const old = item(`Count:1b,tag:{k:1,display:{Name:'{"text":"N"}'}}`, 3700);
    expect(old).toMatchObject({ id: "minecraft:clock", amount: 1, name: "N" });
    expect(nbtToPlain(deserializeStorage(old.components!))).toEqual({ "minecraft:custom_data": { k: 1 } });
    expect(item(`count:1,components:{"minecraft:custom_name":"N","minecraft:custom_data":{k:1}}`, 5023)).toEqual(old);
  });

  it("対応するアイテムがない額縁と、読み取れない額縁・重複した UUID を報告する", () => {
    const placed = collect([
      `{id:"minecraft:item_frame",Pos:[1.5d,2.5d,3.03125d],Tags:["a"],UUID:[I;1,2,3,4],Item:{id:"minecraft:stick",count:1}}`,
      `{id:"minecraft:item_frame",Pos:[2.5d,2.5d,3.03125d],Tags:["a"],UUID:[I;1,2,3,4]}`, `{id:"minecraft:item_frame",Pos:[3.5d,2.5d,3.03125d],Tags:["a"],Facing:9b}`,
    ], 5023, [{ javaId: "minecraft:clock", bedrockId: "minecraft:clock" }] as ItemMapping[]);
    expect(keepFrames(placed, [])).toHaveLength(1);
    expect(placed.report.fields.map(({ field, reason }) => [field, classifyReason("entity", reason)?.code])).toEqual([["Tags", "ENTITY_FRAME_UNREADABLE"], ["Tags", "ENTITY_FRAME_UNREADABLE"], ["Item", "ENTITY_FRAME_ITEM"]]);
  });
});

describe("保存済みの絵画のタグ (#1299)", () => {
  const varint = (value: number): Buffer => value < 128 ? Buffer.of(value) : Buffer.concat([Buffer.of(value & 127 | 128), varint(value >> 7)]);
  const slice = (bytes: Uint8Array) => Buffer.concat([varint(bytes.length), bytes]);
  const digp = (x: number, z: number) => { const key = Buffer.alloc(12); key.write("digp"); key.writeInt32LE(x, 4); key.writeInt32LE(z, 8); return key; };
  const id = (n: number) => { const out = Buffer.alloc(8); out.writeBigInt64LE(BigInt(n)); return out; };
  const actor = (n: number, motif: string, direction: number, pos: number[], tags: string[] = []) => [Buffer.concat([Buffer.from("actorprefix"), id(n)]), writeNbt({name: "", tag: nbt.compound({
    identifier: nbt.string("minecraft:painting"), Motif: nbt.string(motif), Direction: nbt.byte(direction),
    Pos: nbt.list("float", pos.map(nbt.float)), Tags: nbt.list("string", tags.map(nbt.string)),
  })}, "bedrock")] as const;
  /** A Bedrock world whose records are all in the log, as in bedrock-db.test.ts. */
  function writeDb(db: string, records: (readonly [Buffer, Uint8Array])[]): void {
    writeFileSync(join(db, "CURRENT"), "MANIFEST-000002\n");
    writeFileSync(join(db, "MANIFEST-000002"), encodeLog(Buffer.of(2, 3, 4, 9)));
    const header = Buffer.alloc(12);
    header.writeBigUInt64LE(10n);
    header.writeUInt32LE(records.length, 8);
    writeFileSync(join(db, "000003.log"), encodeLog(Buffer.concat([header, ...records.flatMap(([key, value]) => [Buffer.of(1), slice(key), slice(value)])])));
  }

  it("Chunker が書いた絵画を位置・向き・絵柄で照合してタグを付け、見つからない絵画だけ警告する", () => {
    const paintings = [
      // Two paintings in one block, on facing walls.
      `{id:"minecraft:painting",Pos:[1.5d,2.5d,3.03125d],facing:0b,variant:"minecraft:kebab",Tags:["s"]}`,
      `{id:"minecraft:painting",Pos:[1.5d,2.5d,3.96875d],facing:2b,variant:"minecraft:meditative",Tags:["n","x"]}`,
      `{id:"minecraft:painting",Pos:[-15.96875d,2.5d,-1d],Facing:3b,Motive:"minecraft:pool",Tags:["w"]}`,
      `{id:"minecraft:painting",Pos:[40.5d,2.5d,3.03125d],facing:0b,variant:"minecraft:kebab",Tags:["gone"]}`,
      `{id:"minecraft:painting",Pos:[1.5d,2.5d,3.03125d],facing:0b,variant:"example:custom",Tags:["custom"]}`,
    ].map(entity => parseSnbt(entity) as NbtCompound);
    const placed = collectPlacedEntities(world(paintings), false, 5023, []);
    // A variant that Bedrock does not have is reported at once; the others wait for the converted world.
    expect(placed.report.fields.map(issue => [issue.type, issue.field])).toEqual([["minecraft:painting", "Tags"]]);
    expect(placed.paintingTags.map(({ facing, motif, tags }) => [facing, motif, tags])).toEqual([[0, "Kebab", ["s"]], [2, "meditative", ["n", "x"]], [3, "Pool", ["w"]], [0, "Kebab", ["gone"]]]);

    const db = mkdtempSync(join(tmpdir(), "je2be-painting-tags-"));
    try {
      writeDb(db, [
        [digp(0, 0), Buffer.concat([id(1), id(2), id(3)])],
        actor(1, "meditative", 2, [1.5, 2.5, 3.96875]), actor(2, "Kebab", 0, [1.5, 2.5, 3.03125], ["kept"]), actor(3, "Kebab", 0, [5.5, 2.5, 3.03125]),
        [digp(-1, -1), id(4)], actor(4, "Pool", 3, [-15.96875, 2.5, -1]),
      ]);
      restorePaintingTags(db, placed.paintingTags);
      const tags = new Map<number, unknown>();
      editActors(db, [0, -16].map(x => ({ dimension: "minecraft:overworld", pos: [x, 0, x ? -1 : 0] as [number, number, number],
        matches: (tag: NbtCompound) => { tags.set(tags.size + 1, (nbtToPlain(tag) as { Tags: string[] }).Tags); return false; }, apply: () => {} })));
      expect([...tags.values()]).toEqual([["n", "x"], ["kept", "s"], [], ["w"]]);
    } finally { rmSync(db, { recursive: true, force: true }); }
    expect(placed.report.fields.map(issue => [issue.field, issue.pos?.x])).toEqual([["Tags", 1.5], ["Tags", 40.5]]);
  });
});

describe("見た目・中身に関わる保存値 (#856・#1002)", () => {
  const collect = (entities: string[]) => {
    const placed = collectPlacedEntities(world(entities.map(entity => parseSnbt(entity) as NbtCompound)), false, 5023, []);
    const warnings = collectWarnings({
      scores: { objectives: 0, participants: 0, skipped: [] }, storage: { entries: 0, errors: [] }, entities: placed.report,
      datapacks: { functions: 0, omitted: [], nativeLines: { delegated: 0, undelegated: 0 }, diagnostics: [] },
    });
    return { entities: placed.entities, report: placed.report, warnings };
  };
  const at = "Pos:[1.5d,2.5d,3.5d]";

  it.each([
    ["scale", `{id:"minecraft:cat",${at},attributes:[{id:"minecraft:max_health",base:10d},{id:"minecraft:scale",base:1.3d}]}`, ["scale"], "ENTITY_SCALE", "基礎値 1.3"],
    ["generic. 付きの scale", `{id:"minecraft:parrot",${at},attributes:[{id:"minecraft:generic.scale",base:12d}]}`, ["scale"], "ENTITY_SCALE", "基礎値 12"],
    ["旧形式（Name・Base）の scale", `{id:"minecraft:pig",${at},Attributes:[{Name:"minecraft:generic.scale",Base:0.5d}]}`, ["scale"], "ENTITY_SCALE", "基礎値 0.5"],
    ["修飾子だけの scale", `{id:"minecraft:pig",${at},attributes:[{id:"minecraft:scale",base:1d,modifiers:[{id:"a:b",amount:1d,operation:"add_value"}]}]}`, ["scale"], "ENTITY_SCALE", "修飾子 1 件"],
    ["LootTable", `{id:"minecraft:chest_minecart",${at},LootTable:"minecraft:chests/abandoned_mineshaft",LootTableSeed:5L}`, ["LootTable"], "ENTITY_LOOT_TABLE", "minecraft:chests/abandoned_mineshaft"],
    ["クッション", `{id:"minecraft:cushion",${at},color:"brown",block_pos:[I;1,2,3]}`, ["color", "block_pos"], "ENTITY_CUSHION", "brown"],
    ["重力のない防具立ての速度 (#802)", `{id:"minecraft:armor_stand",${at},NoGravity:1b,Motion:[0.25d,0.5d,-0.125d]}`, ["Motion"], "ENTITY_MOTION", "0.25 0.5 -0.125"],
    ["歩いている個体の速度 (#802)", `{id:"minecraft:cow",${at},OnGround:1b,Motion:[0.0339d,-0.0784000015258789d,0d]}`, ["Motion"], "ENTITY_MOTION", "0.0339 -0.0784 0"],
    ["落ち始めた個体の速度 (#802)", `{id:"minecraft:cow",${at},OnGround:0b,Motion:[0d,-0.0784000015258789d,0d]}`, ["Motion"], "ENTITY_MOTION", "0 -0.0784 0"],
    ["marker の速度 (#802)", `{id:"minecraft:marker",${at},Motion:[0d,1d,0d]}`, ["Motion"], "ENTITY_MOTION", "0 1 0"],
  ])("%s を注意として報告する", (_name, entity, fields, code, detail) => {
    const { report, warnings } = collect([entity]);
    expect(report).toMatchObject({ scheduled: 1, skipped: [] });
    expect(report.fields.map(issue => issue.field)).toEqual(fields);
    expect(warnings.map(warning => warning.code)).toEqual(fields.map(() => code));
    expect(warnings[0]).toMatchObject({ severity: "caution", area: "entity", detail: expect.stringContaining(detail) });
  });

  it("保存された属性を渡し、BE の動作が変わらないものだけを警告する (#1206)", () => {
    const placed = collect([
      `{id:"minecraft:zombie",${at},Health:40f,attributes:[{id:"minecraft:max_health",base:40d},{id:"minecraft:armor",base:2d},{id:"minecraft:follow_range",base:35d,modifiers:[{id:"minecraft:random_spawn_bonus",amount:0.1d,operation:"add_multiplied_base"}]}]}`,
      `{id:"minecraft:cow",${at},Health:12f,Attributes:[{Name:"minecraft:generic.max_health",Base:40d,Modifiers:[{UUID:[I;1,2,3,4],Name:"a",Amount:2d,Operation:0}]},{Name:"minecraft:generic.follow_range",Base:3d}]}`,
    ]);
    const states = placed.entities.map(entity => entity.initialState);
    expect(states[0]).toEqual({ attributes: { max_health: { base: 40 }, follow_range: { modifiers: { "minecraft:random_spawn_bonus": { amount: 0.1, operation: "add_multiplied_base" } } } } });
    expect(states[1]).toEqual({ health: 12, attributes: { max_health: { base: 40, modifiers: { "minecraft:00000001-0000-0002-0000-000300000004": { amount: 2, operation: "add_value" } } }, follow_range: { base: 3 } } });
    expect(placed.warnings).toMatchObject([{ code: "ENTITY_ATTRIBUTE", severity: "caution", detail: expect.stringContaining("attribute follow_range") }]);
  });

  it("ボートの木の種類を、種類の名前か Type から引き継ぐ (#879)", () => {
    const entities = ["oak_boat", "pale_oak_boat", "bamboo_chest_raft", "boat", 'chest_boat",Type:"birch', 'boat",Type:"minecraft:cherry'].map(id => `{id:"minecraft:${id}",${at}}`);
    const placed = collectPlacedEntities(world(entities.map(entity => parseSnbt(entity) as NbtCompound)), false, 5023, []);
    expect(placed.report).toMatchObject({ skipped: [], fields: [] });
    expect(placed.entities.map(({ type, boatWood }) => [type, boatWood])).toEqual([["minecraft:boat", undefined], ["minecraft:boat", "pale_oak"], ["minecraft:chest_boat", "bamboo"],
      ["minecraft:boat", undefined], ["minecraft:chest_boat", "birch"], ["minecraft:boat", "cherry"]]);
  });

  it("既定値と、ボート以外の Type は警告しない", () => {
    const { report, warnings } = collect([
      `{id:"minecraft:armor_stand",${at},attributes:[{id:"minecraft:scale",base:1d}]}`,
      `{id:"minecraft:armor_stand",${at},attributes:[{id:"minecraft:scale",base:1d,modifiers:[]}]}`,
      `{id:"minecraft:armor_stand",${at},Attributes:[{Name:"minecraft:generic.scale",Base:1d,Modifiers:[]}]}`,
      `{id:"minecraft:pig",${at},attributes:[{id:"minecraft:max_health",base:30d}]}`,
      `{id:"minecraft:chest_minecart",${at},LootTable:""}`,
      `{id:"minecraft:chest_minecart",${at},Items:[]}`,
      `{id:"minecraft:boat",${at},Type:"oak"}`,
      `{id:"minecraft:boat",${at}}`,
      `{id:"minecraft:fox",${at},Type:"red"}`,
    ]);
    expect(report).toMatchObject({ scheduled: 9, skipped: [], fields: [] });
    expect(warnings).toEqual([]);
  });

  it("止まっている個体の Motion は警告しない (#802)", () => {
    const { report, warnings } = collect([
      `{id:"minecraft:armor_stand",${at},OnGround:1b,Motion:[0d,-0.0784000015258789d,0d]}`,
      `{id:"minecraft:minecart",${at},OnGround:1b,Motion:[0d,0d,5.8207660781829145E-12d]}`,
      `{id:"minecraft:pig",${at},NoAI:1b,Motion:[0d,0d,0d]}`, `{id:"minecraft:pig",${at}}`,
    ]);
    expect(report).toMatchObject({ scheduled: 4, fields: [] });
    expect(warnings).toEqual([]);
  });

  it("表示エンティティの Motion は、0 でないときだけ報告する (#802)", () => {
    const display = (motion: string) => `{id:"minecraft:item_display",${at},Motion:[${motion}]}`;
    expect(collect([display("0d,0d,0d")]).warnings).toEqual([]);
    expect(collect([display("0d,0.5d,0d")]).warnings).toMatchObject([{ code: "ENTITY_MOTION", severity: "caution" }]);
  });

  const looks = [JAVA_DEFAULT_LOOKS, LEGACY_LOOKS].flatMap(table => Object.entries(table).flatMap(([type, keys]) =>
    Object.entries(keys).map(([field, normal]) => ({ type, field, normal }))));
  const saved = (type: string, field: string, value: string | number) => `{id:"minecraft:${type}",${at},${field}:${typeof value === "string" ? JSON.stringify(value) : value}}`;

  it("表のすべてのキーは、既定値では警告せず、既定でない値では専用のコードを出す (#1002)", () => {
    const codes = new Set<string>();
    for (const { type, field, normal } of looks) {
      const same = collect([saved(type, field, typeof normal === "string" && field.endsWith("ariant") ? `minecraft:${normal}` : normal)]);
      expect(same.report, `${type} ${field}`).toMatchObject({ scheduled: 1, fields: [] });
      expect(same.warnings).toEqual([]);
      const { report, warnings } = collect([saved(type, field, typeof normal === "string" ? "minecraft:other" : normal + 1)]);
      expect(report.fields.map(issue => issue.field), `${type} ${field}`).toEqual([field]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.severity).toBe("caution");
      codes.add(warnings[0]!.code);
    }
    expect([...codes].sort()).toEqual(["ENTITY_COLOR", "ENTITY_LOOK_STATE", "ENTITY_SIZE", "ENTITY_SOUND_VARIANT", "ENTITY_VARIANT"]);
  });

  it.each([
    ["cat", "variant", '"minecraft:white"', "ENTITY_VARIANT", "white"], ["horse", "Variant", "1027", "ENTITY_VARIANT", "1027"],
    ["mooshroom", "Type", '"brown"', "ENTITY_VARIANT", "brown"], ["rabbit", "RabbitType", "99", "ENTITY_VARIANT", "99"],
    ["pig", "sound_variant", '"minecraft:big"', "ENTITY_SOUND_VARIANT", "big"], ["wolf", "CollarColor", "11b", "ENTITY_COLOR", "11"],
    ["sheep", "Color", "7b", "ENTITY_COLOR", "7"], ["salmon", "type", '"large"', "ENTITY_SIZE", "large"],
    ["sheep", "Sheared", "1b", "ENTITY_LOOK_STATE", "1"], ["polar_bear", "Glowing", "1b", "ENTITY_LOOK_STATE", "1"],
    ["polar_bear", "leash", "[I;-36,0,-96]", "ENTITY_FIELD_NOT_RESTORED", ""],
  ])("%s の %s:%s を %s として報告する (#1002)", (type, field, value, code, detail) => {
    const { report, warnings } = collect([`{id:"minecraft:${type}",${at},${field}:${value}}`]);
    expect(report.fields.map(issue => issue.field)).toEqual([field]);
    expect(warnings).toMatchObject([{ code, severity: "caution", detail: expect.stringContaining(detail) }]);
  });

  it("描画されない種類の発光・発光していない個体・復元する IsBaby は警告しない (#1002)", () => {
    const { report, warnings } = collect([
      `{id:"minecraft:marker",${at},Glowing:1b}`, `{id:"minecraft:pig",${at},Glowing:0b}`,
      `{id:"minecraft:zombie",${at},IsBaby:1b}`, `{id:"minecraft:zombie",${at},IsBaby:0b}`,
    ]);
    expect(report).toMatchObject({ scheduled: 4, fields: [] });
    expect(warnings).toEqual([]);
  });
});

describe("カスタム data (#1050)", () => {
  const data = nbt.compound({ room: nbt.string("a"), big: { type: "long", value: 9007199254740993n } });
  const collect = (entities: NbtCompound[], version = 5023) => collectPlacedEntities(world(entities), false, version, []);
  const kept = (entity: { initialState?: { data?: string } } | undefined) => entity?.initialState?.data === undefined ? undefined : deserializeStorage(entity.initialState.data);

  it("mob・乗り物・落下アイテム・表示エンティティ・額縁の data を引き継ぎ、警告しない", () => {
    const { entities, frames, report } = collect([
      base("minecraft:pig", { data }), base("minecraft:minecart", { data }), base("minecraft:item_display", { data }),
      base("minecraft:item", { data, Item: nbt.compound({ id: nbt.string("minecraft:stone"), count: nbt.int(1) }) }),
      base("minecraft:item_frame", { Facing: nbt.byte(1), data }),
    ]);
    expect(entities.map(kept)).toEqual([data, data, data, data]);
    expect(report.fields.filter(({ field }) => field === "data")).toEqual([]);
    // タグも名前もなくても、data を持つ額縁にはエンティティを付ける。
    expect(keepFrames({ frames, report }, []).map(kept)).toEqual([data]);
  });

  it("1.21.4 以前の data は、Java と同じく捨てる", () => {
    const { entities, report } = collect([
      base("minecraft:pig", { data }), base("minecraft:item_display", { data }),
      base("minecraft:item", { data, Item: nbt.compound({ id: nbt.string("minecraft:stone"), count: nbt.int(1) }) }),
    ], 4189);
    expect(entities.map(kept)).toEqual([undefined, undefined, undefined]);
    expect(report.fields.filter(({ field }) => field === "data")).toEqual([]);
  });

  it("Chunker に渡す絵画の data は理由付きで報告する", () => {
    const { report } = collect([base("minecraft:painting", { variant: nbt.string("minecraft:kebab"), facing: nbt.byte(0), data })]);
    expect(report.fields).toMatchObject([{ type: "minecraft:painting", field: "data", reason: "Chunker に渡した絵画のカスタム data は引き継がれない" }]);
    expect(classifyReason("entity", report.fields[0]!.reason)?.code).toBe("ENTITY_CHUNKER_PAINTING_DATA");
  });
});

describe("保存された落下アイテム (#1201)", () => {
  const mappings: ItemMapping[] = ["apple", "clock", "stone"].map(id => ({ java: `minecraft:${id}`, bedrock: { id: `minecraft:${id}`, data: 0 } }) as unknown as ItemMapping);
  const place = (snbt: string, dataVersion = 5023, items: ItemMapping[] = []) =>
    collectPlacedEntities(world([base("minecraft:item", Object.fromEntries((parseSnbt(snbt) as NbtCompound).value))]), false, dataVersion, items);
  const codes = (placed: ReturnType<typeof place>) => placed.report.fields.map(({ field, reason }) => [field, classifyReason("entity", reason)?.code]);

  it("中身・Age・PickupDelay・所有者・速度・名前・タグを渡す", () => {
    const { entities, report } = place('{UUID:[I;1,2,3,4],Health:5s,Age:-32768s,PickupDelay:32767s,NoGravity:1b,Motion:[0.5d,-0.25d,20d],Owner:[I;5,6,7,8],Thrower:[I;1,1,1,1],Tags:["a"],CustomName:"Name",Item:{id:"minecraft:clock",count:3,components:{"minecraft:custom_data":{k:1},"minecraft:custom_name":"Dial"}}}');
    expect(report).toMatchObject({ scheduled: 1, skipped: [], fields: [] });
    const [item] = entities, { components, ...stack } = item!.savedItem!.stack;
    expect(item).toMatchObject({ type: "minecraft:item", uuid: "00000001-0000-0002-0000-000300000004", tags: ["a"], rot: { x: 10, y: 90 }, initialState: { name: { display: "Name" } } });
    expect(stack).toEqual({ id: "minecraft:clock", amount: 3, name: "Dial" });
    expect(nbtToPlain(deserializeStorage(components!))).toEqual({ "minecraft:custom_data": { k: 1 } });
    // Java は 10 を超える速度の成分を 0 にして読み込む。
    expect(item!.savedItem).toMatchObject({ fields: { age: -32768, pickupDelay: 32767, owner: [5, 6, 7, 8], thrower: [1, 1, 1, 1] }, motion: [0.5, -0.25, 0], noGravity: true });
  });

  it("1.20.4 以前の Count と tag を今の形で渡す", () => {
    const { entities, report } = place(`{Item:{id:"minecraft:clock",Count:2b,tag:{k:1,display:{Name:'{"text":"Dial"}'}}}}`, 3700);
    expect(report.fields).toEqual([]);
    expect(entities[0]!.savedItem!.stack).toMatchObject({ id: "minecraft:clock", amount: 2, name: "Dial" });
    expect(nbtToPlain(deserializeStorage(entities[0]!.savedItem!.stack.components!))).toEqual({ "minecraft:custom_data": { k: 1 } });
  });

  it("1.20.5〜1.21.3 の JSON の名前と数値の custom_model_data を今の形で渡す", () => {
    const { entities } = place(`{Item:{id:"minecraft:clock",count:1,components:{"minecraft:custom_name":'{"text":"Dial"}',"minecraft:custom_model_data":7}}}`, 3839);
    const { components, name } = entities[0]!.savedItem!.stack;
    expect([name, nbtToPlain(deserializeStorage(components!))]).toEqual(["Dial", { "minecraft:custom_model_data": { floats: [7] } }]);
  });

  it("再現できない値を省いて報告し、アイテムがない個体と対応のない種類はスキップする", () => {
    const partial = place('{Health:3s,Fire:20s,Invulnerable:1b,Item:{id:"minecraft:stone",count:1,components:{"minecraft:can_break":{blocks:"#minecraft:logs"},"minecraft:container":[],"minecraft:rarity":"epic","minecraft:max_stack_size":1}}}');
    expect(partial.entities).toHaveLength(1);
    expect(Object.fromEntries(codes(partial))).toMatchObject({
      "Item.components.minecraft:can_break": "ENTITY_ITEM_ADVENTURE", "Item.components.minecraft:container": "ENTITY_ITEM_DATA",
      Health: "ENTITY_ITEM_HEALTH", Fire: "ENTITY_FIELD_NOT_RESTORED",
    });
    expect(codes(partial)).toEqual(expect.arrayContaining([["Item", "ENTITY_ITEM_APPEARANCE"], ["Item", "ENTITY_ITEM_EFFECT"], ["Invulnerable", expect.any(String)]]));
    const skipped = (placed: ReturnType<typeof place>) => [placed.entities.length, placed.report.skipped.map(({ reason }) => classifyReason("entity", reason)?.code)];
    expect(skipped(place("{}"))).toEqual([0, ["ENTITY_ITEM_EMPTY"]]);
    expect(skipped(place('{Item:{id:"minecraft:unknown_thing",count:1}}', 5023, mappings))).toEqual([0, ["ENTITY_ITEM_TYPE"]]);
  });
});

describe("collectPlacedEntities: 村人の職業と服装 (#1936)", () => {
  const villager = (id: string, profession: string, level = 1) => base(id, { VillagerData: nbt.compound({ profession: nbt.string(profession), type: nbt.string("minecraft:desert"), level: nbt.int(level) }) });
  it("職業と服装を渡し、反映できないものを理由付きで残す", () => {
    const { entities, report } = collectPlacedEntities(world([villager("minecraft:villager", "minecraft:nitwit"), villager("minecraft:villager", "minecraft:none", 2),
      villager("minecraft:villager", "other:miner"), villager("minecraft:zombie_villager", "minecraft:farmer")]), false, 5023, []);
    expect(entities.map(({ type, initialState }) => [type, initialState?.villager])).toEqual([
      ["minecraft:villager_v2", { profession: "nitwit", clothes: "desert" }], ["minecraft:villager_v2", { profession: "none", clothes: "desert" }],
      ["minecraft:villager_v2", { profession: "none", clothes: "desert" }], ["minecraft:zombie_villager_v2", undefined],
    ]);
    expect(report.fields.map(({ type, field }) => [type, field])).toEqual([["minecraft:villager", "VillagerData.level"], ["minecraft:villager", "VillagerData.profession"], ["minecraft:zombie_villager", "VillagerData"]]);
    for (const { reason } of report.fields) expect(classifyReason("entity", reason)?.code, reason).toBe("ENTITY_VILLAGER");
  });
});

it("keeps the components of saved equipment and the items in minecarts and villagers (#1166)", () => {
  const entity = (text: string) => parseSnbt(text.replace("{", "{Pos:[1.5d,-50d,2.5d],Rotation:[0f,0f],")) as NbtCompound;
  const data = '"minecraft:custom_data":{key:7}', read = (stored: {components?: string} | undefined) => nbtToPlain(deserializeStorage(stored!.components!));
  const { entities, report } = collectPlacedEntities(world([
    entity(`{id:"minecraft:armor_stand",equipment:{head:{id:"minecraft:iron_helmet",count:1,components:{${data},"minecraft:damage":5}},feet:{id:"minecraft:iron_boots",count:1}}}`),
    entity(`{id:"minecraft:chest_minecart",Items:[{Slot:4b,id:"minecraft:paper",count:3,components:{${data}}},{Slot:6b,id:"minecraft:chest",count:1,components:{"minecraft:container":[]}}]}`),
    entity(`{id:"minecraft:villager",Inventory:[{id:"minecraft:bread",count:3}]}`),
    entity(`{id:"minecraft:allay",Inventory:[{id:"minecraft:bread",count:3}]}`),
  ]), false, 4903, []);
  const [stand, cart, villager, allay] = entities;
  expect(stand!.equipment).toMatchObject([{ slot: "Head", type: "minecraft:iron_helmet", damage: 5, stack: { id: "minecraft:iron_helmet", amount: 1, damage: 5 } }, { slot: "Feet" }]);
  expect(read(stand!.equipment[0]!.stack)).toEqual({ "minecraft:custom_data": { key: 7 } });
  expect(stand!.equipment[1]).not.toHaveProperty("stack");
  expect(cart!.contents).toMatchObject([{ slot: 4, stack: { id: "minecraft:paper", amount: 3 } }, { slot: 6, stack: { id: "minecraft:chest", amount: 1 } }]);
  expect(read(cart!.contents![0]!.stack)).toEqual({ "minecraft:custom_data": { key: 7 } });
  expect(villager!.contents).toEqual([{ slot: 0, stack: { id: "minecraft:bread", amount: 3 } }]);
  expect(allay).not.toHaveProperty("contents");
  expect(report.fields.map(({ type, field, reason }) => [type, field, classifyReason("entity", reason)?.code])).toEqual([
    ["minecraft:chest_minecart", "Items[6]", "ENTITY_CONTENTS"], ["minecraft:allay", "Inventory", "ENTITY_FIELD_NOT_RESTORED"],
  ]);
});

it("reads the tag of equipment that Java 1.20.4 saved (#1166)", () => {
  const stand = parseSnbt(`{id:"minecraft:armor_stand",Pos:[1.5d,-50d,2.5d],ArmorItems:[{},{},{},{id:"minecraft:iron_helmet",Count:1b,tag:{Damage:5,key:7}}],HandItems:[{id:"minecraft:iron_sword",Count:1b,tag:{Damage:0}},{}]}`) as NbtCompound;
  const { entities: [placed], report } = collectPlacedEntities(world([stand]), false, 3700, []);
  const [head, hand] = placed!.equipment;
  expect(head).toMatchObject({ slot: "Head", damage: 5 });
  expect(nbtToPlain(deserializeStorage(head!.stack!.components!))).toEqual({ "minecraft:custom_data": { key: 7 } });
  expect(hand).toEqual({ slot: "Mainhand", type: "minecraft:iron_sword", count: 1 });
  expect(report.fields).toEqual([]);
});
