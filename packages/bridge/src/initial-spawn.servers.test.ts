// 初期スポーンが床の中にあるワールドで、Java がプレイヤーを立たせる高さと、変換後の SpawnY（#1766）。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { child, nbt, nbtToPlain, paletteEntry, readBedrockLevelDat, writeNbt } from "@je2be/core";
import { centerCollision, collectWarnings, convertWorld, javaGrammarSources, JavaWorld, readGzipNbt, setupJavaGrammar } from "@je2be/converter";
import { BedrockServer } from "./bedrock.ts";
import { JavaClient } from "./java-client.ts";
import { JavaServer } from "./java.ts";
import { paths } from "./paths.ts";
import { createSimulatedPlayerPack, spawnSimulatedPlayers } from "./simulated-player.ts";

const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as { chunker: { version: string } };
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);

interface Column { blocks: Record<string, string>; adventure: number; survival: number | null }
/** 初期スポーンの高さを 0 とした列と、Java 26.3 に入ったプレイヤーの高さ。JE2BE_RECORD=1 で記録し直す */
const recordFile = new URL("../../converter/src/initial-spawn.java.json", import.meta.url);
const record = JSON.parse(readFileSync(recordFile, "utf8")) as Record<string, Column>;
const SPAWN_Y = 100;

async function joinedHeight(java: JavaServer, name: string): Promise<number> {
  const client = await JavaClient.join(java.port, name);
  try {
    return Number(/\[[^,]+, (-?[\d.]+)d,/.exec(await java.exec(`data get entity ${name} Pos`))![1]);
  } finally {
    client.leave();
  }
}

it("puts a joining player where the record says", async () => {
  const java = await JavaServer.start({ forceload: [0, 0, 63, 63] });
  try {
    await java.exec("whitelist off");
    await java.exec("gamerule respawn_radius 0");
    const columns = Object.entries(record).map(([name, column], i) => ({ name, column, x: 4 + i % 7 * 8, z: 4 + Math.floor(i / 7) * 8 }));
    for (const { column, x, z } of columns) for (const [y, block] of Object.entries(column.blocks)) {
      expect(await java.exec(`setblock ${x} ${SPAWN_Y + Number(y)} ${z} ${block} strict`)).toContain("Changed");
    }
    const measured: Record<string, Column> = {};
    let players = 0;
    for (const { name, column, x, z } of columns) {
      await java.exec(`setworldspawn ${x} ${SPAWN_Y} ${z}`);
      const heights: number[] = [];
      for (const mode of ["adventure", "survival"]) {
        await java.exec(`defaultgamemode ${mode}`);
        heights.push(await joinedHeight(java, `p${players++}`) - SPAWN_Y);
      }
      // ほかの列にない高さは、列の上面が平らでなく、下の地面まで降りたもの
      measured[name] = { blocks: column.blocks, adventure: heights[0]!, survival: heights[1]! < -10 ? null : heights[1]! };
    }
    if (process.env.JE2BE_RECORD) writeFileSync(recordFile, `{\n${Object.entries(measured).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`);
    else expect(measured).toEqual(record);
  } finally {
    await java.stop();
  }
});

/** 当たり判定に関わらない状態。1 通りだけ調べる */
const IRRELEVANT = new Set(("powered lit power distance persistent instrument note triggered waterlogged east west north south up moisture stage enabled crafting "
  + "orientation shape hinge rotation has_book occupied hydration age charges mode tilt bloom sculk_sensor_phase vault_state trial_spawner_state ominous "
  + "cracked natural side_chain creaking_heart_state in_wall hatch").split(" "));
/** 置いた体で変わるブロック、体を飛ばすか引き止めて高さを読めないブロック、置いても残らないブロック */
const SKIPPED = /^minecraft:(?:brittle_ice|(?:.+_)?air|water|lava|fire|soul_fire|bubble_column|moving_piston|nether_portal|end_portal|end_gateway|tnt|redstone_wire|turtle_egg|potent_sulfur|cobweb|big_dripleaf|.*mushroom_block|mushroom_stem)$/;

it("knows which blocks a player in the middle of the block touches", async () => {
  const blocks = JSON.parse(readFileSync(paths.blocksReport, "utf8")) as Record<string, { states: { default?: boolean; properties?: Record<string, string> }[] }>;
  const states = new Set<string>();
  for (const [id, block] of Object.entries(blocks)) {
    if (SKIPPED.test(id)) continue;
    const defaults = block.states.find(state => state.default)!.properties ?? {};
    for (const { properties = {} } of block.states) {
      const entries = Object.entries(defaults).map(([key, value]) => {
        if (key === "waterlogged") return [key, "false"];
        if (IRRELEVANT.has(key) || /^slot_/.test(key)) return [key, value];
        // 中央に立つ体には、横向きの違いは表れない
        return [key, key === "facing" && /^(?:south|east|west)$/.test(properties[key]!) ? "north" : properties[key]!];
      });
      states.add(id + (entries.length ? `[${entries.map(entry => entry.join("=")).join(",")}]` : ""));
    }
  }
  const list = [...states], layers = Math.ceil(list.length / 1024);
  // 隣のブロックが変わると壊れるものがあるので、1 つおきに置く
  const at = (i: number) => ({ x: i % 32 * 2, y: Math.floor(i / 1024) * 8, z: Math.floor(i / 32) % 32 * 2 });
  const pack = mkdtempSync(join(tmpdir(), "je2be-spawn-pack-"));
  mkdirSync(join(pack, "data/spawn/function"), { recursive: true });
  writeFileSync(join(pack, "pack.mcmeta"), JSON.stringify({ pack: { description: "spawn", min_format: [100, 0], max_format: [200, 0] } }));
  writeFileSync(join(pack, "data/spawn/function/place.mcfunction"), [...Array.from({ length: layers }, (_, i) => `fill 0 ${i * 8 - 1} 0 63 ${i * 8 - 1} 63 stone`), ...list.flatMap((block, i) => {
    const { x, y, z } = at(i);
    // マネキンの体はプレイヤーと同じ大きさ
    return [`setblock ${x} ${y} ${z} ${block} strict`, `summon mannequin ${x}.5 ${y + 1.7} ${z}.5 {Tags:["b${i}"],Invulnerable:1b}`];
  })].join("\n"));
  let java: JavaServer | undefined;
  try {
    java = await JavaServer.start({ datapacks: [pack] });
    for (const rule of ["random_tick_speed 0", "max_command_sequence_length 100000", "spawn_mobs false"]) await java.exec(`gamerule ${rule}`);
    await java.exec("function spawn:place");
    // スライムブロックの上で跳ねるのが収まるまで待つ
    await java.waitGameTicks(200);
    const world = new JavaWorld(java.worldDirectory);
    await java.stop();
    java = undefined;
    const tops = new Map<string, number>();
    for (const entity of world.entities()) {
      const { Tags: tags, Pos: pos } = nbtToPlain(entity) as { Tags?: string[]; Pos: number[] };
      const i = Number(tags?.[0]?.slice(1) ?? NaN);
      if (i >= 0) tops.set(list[i]!, pos[1]! - at(i).y);
    }
    expect(tops.size).toBe(list.length);
    const wrong = [...tops].filter(([block, top]) => {
      const shape = centerCollision(paletteEntry(nbt.string(block)));
      return !!shape !== top > 0.001 || (shape?.top ?? 0) > 1 !== top > 1.001;
    });
    expect(wrong).toEqual([]);
  } finally {
    await java?.stop();
    rmSync(pack, { recursive: true, force: true });
  }
});

it("converts a world spawn inside a floor to the height where Java puts the player", async () => {
  const work = mkdtempSync(join(tmpdir(), "je2be-initial-spawn-"));
  const [x, y, z] = [8, -40, 8];
  try {
    const java = await JavaServer.start({ forceload: [0, 0, 31, 31] });
    let joined: number;
    try {
      for (const command of ["whitelist off", "gamerule respawn_radius 0", "defaultgamemode adventure", `fill 5 ${y} 5 11 ${y} 11 stone`, `setworldspawn ${x} ${y} ${z}`]) await java.exec(command);
      joined = await joinedHeight(java, "walker");
      expect(joined).toBe(y + 1);
    } finally {
      await java.stop();
    }
    const input = java.worldDirectory;
    const convert = (name: string) => {
      const output = join(work, name);
      const report = convertWorld(input, output, { java: paths.java, chunkerJar });
      const level = readBedrockLevelDat(readFileSync(join(output, "level.dat"))).root.tag.value;
      return { output, spawn: ["SpawnX", "SpawnY", "SpawnZ"].map(key => level.get(key)?.value), warnings: collectWarnings(report).filter(({ code }) => code === "WORLD_SPAWN_RAISED") };
    };
    const inFloor = convert("in-floor");
    expect(inFloor.spawn).toEqual([x, joined, z]);
    expect(inFloor.warnings).toEqual([expect.objectContaining({ area: "world_setting", severity: "info", where: "level.dat Data.spawn.pos", what: `初期スポーン (${x}, ${y}, ${z}) の y を ${joined} に変更` })]);

    // 床の上の空気の中を指すワールドは変えない
    const levelFile = join(input, "level.dat"), level = readGzipNbt(levelFile), spawn = child(child(level, "Data"), "spawn");
    if (spawn?.type !== "compound") throw new Error("Missing Data.spawn");
    spawn.value.set("pos", { type: "intArray", value: Int32Array.of(x, y + 3, z) });
    writeFileSync(levelFile, gzipSync(writeNbt({ name: "", tag: level }, "java")));
    const inAir = convert("in-air");
    expect(inAir.spawn).toEqual([x, y + 3, z]);
    expect(inAir.warnings).toEqual([]);

    // 擬似プレイヤーを床から持ち上げる道具（createSpawnedPlayerPack）は使わない
    const pack = createSimulatedPlayerPack(["walker"], true);
    let bds: BedrockServer | undefined;
    try {
      bds = await BedrockServer.start({ world: inFloor.output, worldSettings: "preserve", behaviorPacks: [pack], betaApis: true });
      await spawnSimulatedPlayers(bds, ["walker"], true);
      /** 座標に置いて 60 tick 後の足の高さ */
      const settle = async (height: number) => {
        expect(await bds!.exec(`tp walker ${x}.5 ${height} ${z}.5`)).toMatchObject({ ok: true, result: { successCount: 1 } });
        await bds!.waitTicks(60);
        const start = bds!.log.length;
        bds!.console("querytarget @a[name=walker]");
        const line = await bds!.waitForLog(l => bds!.log.indexOf(l, start) >= start && /"y" : /.test(l), 5000, "player height");
        // 返る高さは目の位置
        return Number(/"y" : (-?[\d.]+)/.exec(line)![1]) - 1.62;
      };
      expect(await settle(Number(inFloor.spawn[1]))).toBeCloseTo(joined, 2);
      // 元の高さでは床を抜けて、下の地面まで落ちる
      expect(await settle(y)).toBeCloseTo(-60, 2);
    } finally {
      await bds?.stop();
      rmSync(pack, { recursive: true, force: true });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

const NETHER_SPAWN = "execute in minecraft:the_nether run setworldspawn 10 70 12";

it("warns about a world spawn in another dimension, where Java runs load, tick and scheduled functions", async () => {
  const work = mkdtempSync(join(tmpdir(), "je2be-nether-spawn-"));
  const pack = join(work, "pack"), names = ["load", "tick", "scheduled"];
  mkdirSync(join(pack, "data/probe/function"), { recursive: true });
  mkdirSync(join(pack, "data/minecraft/tags/function"), { recursive: true });
  writeFileSync(join(pack, "pack.mcmeta"), JSON.stringify({ pack: { description: "nether spawn", min_format: [100, 0], max_format: [200, 0] } }));
  for (const name of names) writeFileSync(join(pack, `data/probe/function/${name}.mcfunction`),
    ["overworld", "the_nether"].map(id => `execute if dimension minecraft:${id} run data modify storage probe:dimension ${name} set value "${id}"`).join("\n"));
  for (const name of ["load", "tick"]) writeFileSync(join(pack, `data/minecraft/tags/function/${name}.json`), JSON.stringify({ values: [`probe:${name}`] }));
  try {
    const java = await JavaServer.start({ datapacks: [pack] });
    try {
      await java.exec(NETHER_SPAWN);
      await java.exec("data remove storage probe:dimension load");
      await java.exec("reload");
      await java.exec("schedule function probe:scheduled 1t");
      await java.waitGameTicks(5);
      for (const name of names) expect(await java.exec(`data get storage probe:dimension ${name}`), name).toContain('"the_nether"');
    } finally {
      await java.stop();
    }
    const output = join(work, "converted");
    const report = convertWorld(java.worldDirectory, output, { java: paths.java, chunkerJar });
    const level = readBedrockLevelDat(readFileSync(join(output, "level.dat"))).root.tag.value;
    expect(["SpawnX", "SpawnY", "SpawnZ"].map(key => level.get(key)?.value)).toEqual([10, 70, 12]);
    expect(collectWarnings(report).filter(({ code }) => code?.startsWith("WORLD_SPAWN_"))).toEqual([expect.objectContaining({
      code: "WORLD_SPAWN_DIMENSION", area: "world_setting", severity: "action", where: "level.dat Data.spawn.dimension", what: "minecraft:the_nether の初期スポーン (10, 70, 12)",
    })]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

it.each([
  ["1.21.8", "Can only set the world spawn for overworld", undefined],
  ["1.21.9", "in minecraft:the_nether", { dimension: "minecraft:the_nether", pos: [10, 70, 12] }],
])("saves the dimension of the world spawn only from Java 1.21.9: %s", async (version, answer, spawn) => {
  const java = await JavaServer.start({ runtime: await setupJavaGrammar(javaGrammarSources().find(source => source.version === version)!) });
  try {
    expect(await java.exec(NETHER_SPAWN)).toContain(answer);
    await java.exec("save-all flush");
    const { Data } = nbtToPlain(readGzipNbt(join(java.worldDirectory, "level.dat"))) as { Data: { spawn?: object } };
    if (spawn) expect(Data.spawn).toMatchObject(spawn);
    else expect(Data.spawn).toBeUndefined();
  } finally {
    await java.stop();
  }
});
