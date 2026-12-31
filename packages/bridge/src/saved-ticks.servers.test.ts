// #1765: 押された状態で保存された感圧板などが戻る時期。Java は保存した block_ticks の予約で戻し、予約がなければ戻さない。
// 予約を Chunker の出力に書き足した BE と、読み込みからの tick で比べる。残る差（#1778）は、最後の照合に書く。
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, gunzipSync, inflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { child, nbt, rewriteRegion, type NbtCompound } from "@je2be/core";
import { convertWorld, SCRIPT_API_VERSION } from "@je2be/converter";
import { BedrockServer } from "./bedrock.ts";
import { JavaServer, waitForJavaChunk } from "./java.ts";
import { jsonLines } from "./poc-kit.ts";
import { paths, repoRoot } from "./paths.ts";
import { rewriteResources } from "./rewrite-resources.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { javaTicks } from "./scenario/run-java.ts";

interface Cell { id: string; block: string; on: string; x: number; z: number; states?: string; delay?: number; stand?: string; rider?: string;
  /** ほかの操作でできるブロック。saved は保存の前、later は読み込みの後。 */
  made?: "saved" | "later" }
const plates: Record<string, string> = {
  oak_pressure_plate: "powered=true", stone_pressure_plate: "powered=true", polished_blackstone_pressure_plate: "powered=true",
  light_weighted_pressure_plate: "power=1", heavy_weighted_pressure_plate: "power=1",
};
/** 押された状態と、書き足す予約の tick */
const parts: Record<string, [on: string, delay: number, states?: string]> = {
  stone_button: ["powered=true", 20, "face=floor"], oak_button: ["powered=true", 30, "face=floor"], tripwire: ["powered=true", 10],
  observer: ["powered=true", 10, "facing=up"], detector_rail: ["powered=true", 20], lightning_rod: ["powered=true", 8],
  waxed_oxidized_lightning_rod: ["powered=true", 8], lectern: ["powered=true", 10, "has_book=true"],
  sculk_sensor: ["sculk_sensor_phase=active", 30, "power=10"], calibrated_sculk_sensor: ["sculk_sensor_phase=active", 10, "power=10"],
  target: ["power=15", 8],
};
const stand = "armor_stand", FAR_ID = "stone_pressure_plate.far", KEPT_ID = "rider.kept", HOOK_ID = "tripwire_hook.line", COPY_ID = "clone.copy", EARLY_ID = "stone_pressure_plate.early";
const cells: Cell[] = [
  // 防具立てが押した感圧板。gone は保存の前に、stays は読み込みの 49 tick 後に消える。set は setblock で置いただけ。
  ...Object.entries(plates).flatMap(([block, on], i): Cell[] => ["gone", "stays", "set"].map((kind, j) =>
    ({ id: `${block}.${kind}`, block, on, x: 3 + i * 4, z: 3 + j * 4, ...(kind === "set" ? { states: on } : { stand: kind }) }))),
  // 予約が、変換後に防具立てを置き直すより早い。
  { id: EARLY_ID, block: "stone_pressure_plate", on: "powered=true", x: 27, z: 3, stand: "stays", delay: 2 },
  // 60 tick 目に初めて読み込むチャンク。
  { id: FAR_ID, block: "stone_pressure_plate", on: "powered=true", x: 200, z: 3, stand: "gone" },
  // 感圧板のマスの text_display に乗った村人が押す。stand は台、rider は村人が消える時期。
  { id: "rider.both", block: "stone_pressure_plate", on: "powered=true", x: 43, z: 3, stand: "stays", rider: "stays" },
  { id: "rider.only", block: "stone_pressure_plate", on: "powered=true", x: 47, z: 3, stand: "kept", rider: "stays" },
  { id: KEPT_ID, block: "stone_pressure_plate", on: "powered=true", x: 51, z: 3, stand: "kept", rider: "kept" },
  { id: "tripwire.line", block: "tripwire", on: "powered=true", x: 35, z: 3, stand: "gone" },
  { id: HOOK_ID, block: "tripwire_hook", on: "powered=true", x: 34, z: 3, made: "saved" },
  // 的の信号は、隣のレッドストーンの粉で見る。
  { id: "target.tick.wire", block: "redstone_wire", on: "power=15", x: 44, z: 19, made: "saved" },
  { id: "target.none.wire", block: "redstone_wire", on: "power=15", x: 44, z: 23, made: "saved" },
  // 防具立てが押している感圧板を、103 tick 目に clone した先。防具立ては写らない。
  { id: COPY_ID, block: "stone_pressure_plate", on: "powered=true", x: 60, z: 3, made: "later" },
  ...Object.entries(parts).flatMap(([block, [on, delay, states]], i): Cell[] => [true, false].map((tick, j) =>
    ({ id: `${block}.${tick ? "tick" : "none"}`, block, on, x: 3 + i * 4, z: 19 + j * 4, states: [on, states].filter(Boolean).join(), ...(tick && { delay }) }))),
];
const pressed = cells.filter(({ stand, id }) => stand && id !== FAR_ID);
const at = ({ x, z }: Cell) => `${x} -60 ${z}`;
const events: Record<number, string[]> = {
  49: ["kill @e[tag=stays]"],
  100: pressed.map(({ x, z }) => `summon ${stand} ${x}.5 -60 ${z}.5 {Tags:["again"]}`),
  103: ["clone 7 -60 3 7 -60 3 60 -60 3"],
  140: ["kill @e[tag=again]"],
};
const FAR = 60, END = 190;
const objectives = ["off", "again", "left"];
/** 戻った tick、100 tick 目に乗り直して押された tick、また戻った tick。-1 はなかったこと。`loaded` は遠いチャンクを初めて読めた tick。 */
type Times = Record<string, number[]>;
const first = (objective: string, id: string, condition: string) =>
  `execute unless score ${id} ${objective} matches 0.. ${condition} run scoreboard players operation ${id} ${objective} = #t t`;
const datapack = {
  functions: {
    "p:tick": [
      ...Object.entries({ ...events, [FAR]: ["forceload add 200 3"] }).flatMap(([t, commands]) => commands.map(command => `execute if score #t t matches ${t} run ${command}`)),
      `execute if score #t t matches ..${END} run function p:see`,
      "scoreboard players add #t t 1",
    ],
    "p:see": [first("off", "loaded", "if loaded 200 -60 3")].concat(cells.flatMap(cell => {
      const on = `block ${at(cell)} ${cell.block}[${cell.on}]`, off = `if loaded ${at(cell)} unless ${on}`;
      return [
        first("left", cell.id, `if score ${cell.id} again matches 0.. ${off}`), first("again", cell.id, `if score ${cell.id} off matches 0.. if score #t t matches 100.. if ${on}`),
        first("off", cell.id, off),
      ];
    })),
  },
  functionTags: { "minecraft:tick": { values: ["p:tick"] } },
};

/** 保存したワールドに、`delay` のある箱の予約を書く。 */
function saveTicks(world: string): void {
  const region = join(world, "dimensions/minecraft/overworld/region");
  for (const name of readdirSync(region)) {
    const file = join(region, name);
    const out = rewriteRegion(new Uint8Array(readFileSync(file)), (kind, data) => kind === "gzip" ? gunzipSync(data) : inflateSync(data), data => deflateSync(data), chunk => {
      const number = (tag: NbtCompound, key: string) => Number(child(tag, key)?.value);
      const added = cells.filter(({ x, z, delay }) => delay !== undefined && x >> 4 === number(chunk, "xPos") && z >> 4 === number(chunk, "zPos"));
      if (!added.length) return undefined;
      const saved = child(chunk, "block_ticks"), ticks = (saved?.type === "list" ? saved.value : []) as NbtCompound[];
      chunk.value.set("block_ticks", nbt.list("compound", [
        ...ticks.filter(tick => !added.some(({ x, z }) => x === number(tick, "x") && z === number(tick, "z"))),
        ...added.map(({ block, x, z, delay }) => nbt.compound({ i: nbt.string(`minecraft:${block}`), p: nbt.int(0), t: nbt.int(delay!), x: nbt.int(x), y: nbt.int(-60), z: nbt.int(z) })),
      ]));
      return chunk;
    });
    if (out) writeFileSync(file, out);
  }
}

async function javaTimes(saved: string): Promise<Times> {
  let java = await startScenarioJava(datapack);
  try {
    await java.exec("tick freeze");
    for (const command of ["gamerule spawn_mobs false", "forceload add 200 3"]) await java.exec(command);
    await waitForJavaChunk(java, "minecraft:overworld", [200, 0, 3]);
    for (const command of ["fill 0 -61 0 63 -61 63 stone", "setblock 200 -61 3 stone", "setblock 33 -60 3 stone", "setblock 37 -60 3 stone",
      "setblock 34 -60 3 tripwire_hook[facing=east]", "setblock 36 -60 3 tripwire_hook[facing=west]"]) await java.exec(command);
    for (const cell of cells) {
      const { block, states, x, z } = cell;
      if (cell.made) continue;
      expect(await java.exec(`setblock ${at(cell)} ${block}${states ? `[${states}]` : ""} strict`)).toMatch(/^Changed/);
      if (!cell.id.endsWith(".line")) await java.exec(`setblock ${x + 1} -60 ${z} redstone_wire`);
    }
    // 糸を置いた後に、フックをつなぎ直す。
    await java.exec("setblock 34 -60 3 air");
    await java.exec("setblock 34 -60 3 tripwire_hook[facing=east]");
    await javaTicks(java, 20);
    for (const { stand: tag, rider, x, z } of cells) if (tag) await java.exec(rider
      ? `summon text_display ${x}.5 -60 ${z}.5 {Tags:["${tag}"],Passengers:[{id:"villager",NoAI:1b,Tags:["${rider}"]}]}`
      : `summon ${stand} ${x}.5 -60 ${z}.5 {Tags:["${tag}"]}`);
    await javaTicks(java, 3);
    await java.exec("kill @e[tag=gone]");
    for (const cell of cells) if (cell.stand || cell.made === "saved") expect(await java.exec(`execute if block ${at(cell)} ${cell.block}[${cell.on}]`), cell.id).toBe("Test passed");
    await java.exec("forceload remove 200 3");
    await loadScenarioDatapack(java, datapack, []);
    for (const objective of ["t", ...objectives]) await java.exec(`scoreboard objectives add ${objective} dummy`);
    await java.exec("scoreboard players set #t t 0");
    await java.dump({});
  } finally { await java.stop(); }
  cpSync(java.worldDirectory, saved, { recursive: true });
  saveTicks(saved);
  java = await JavaServer.start({ world: saved });
  try {
    await java.waitGameTicks(END + 10);
    const times: Times = {};
    for (const id of ["loaded", ...cells.map(cell => cell.id)]) {
      times[id] = [];
      for (const objective of objectives) times[id]!.push(Number(/ has (\d+) /.exec(await java.exec(`scoreboard players get ${id} ${objective}`))?.[1] ?? -1));
    }
    return times;
  } finally { await java.stop(); }
}

/** 同じ操作を、読み込みからの tick で行う。 */
const probe = `
import {system, world} from "@minecraft/server";
const cells = ${JSON.stringify(cells)}, events = ${JSON.stringify(events)}, times = {};
// The tick goes on after a restart.
let start;
for (const id of ["loaded", ...cells.map(cell => cell.id)]) times[id] = [-1, -1, -1];
const run = system.runInterval(() => {
  start ??= system.currentTick > 20 ? system.currentTick : 0;
  const t = system.currentTick - start, dimension = world.getDimension("overworld");
  for (const command of events[t] ?? []) dimension.runCommand(command.replace(/summon armor_stand (.*) \\{.*/, "summon armor_stand again $1").replace("@e[tag=again]", "@e[name=again]"));
  if (t === ${FAR}) dimension.runCommand("tickingarea add 200 0 3 200 0 3 far");
  for (const {id, x, z} of cells) {
    let block;
    try { block = dimension.getBlock({x, y: -60, z}); } catch {}
    if (!block) continue;
    const states = block.permutation.getAllStates(), time = times[id];
    const on = !!(states.redstone_signal || states.powered_bit || states.button_pressed_bit || states.rail_data_bit) || states.sculk_sensor_phase === 1;
    if (x === 200 && times.loaded[0] < 0) times.loaded[0] = t;
    if (on) { if (time[0] >= 0 && t >= 100 && time[1] < 0) time[1] = t; }
    else if (time[0] < 0) time[0] = t;
    else if (time[1] >= 0 && time[2] < 0) time[2] = t;
  }
  if (t === ${END}) { system.clearRun(run); console.warn("SAVED_TICKS " + JSON.stringify(times)); }
});
`;

/** 最初の起動と、再起動した後の結果 */
async function bedrockTimes(saved: string, work: string): Promise<[Times, Times]> {
  const input = join(work, "input"), world = join(work, "bedrock"), pack = join(work, "probe");
  cpSync(saved, input, { recursive: true });
  // 操作はプローブが行う。
  rmSync(join(input, "datapacks/je2be-scenario/data/minecraft"), { recursive: true });
  const { chunker } = JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as { chunker: { version: string } };
  convertWorld(input, world, { java: paths.java, chunkerJar: join(paths.servers, "tools", `chunker-cli-${chunker.version}.jar`), rewrite: await rewriteResources() });
  mkdirSync(join(pack, "scripts"), { recursive: true });
  writeFileSync(join(pack, "scripts/main.js"), probe);
  writeFileSync(join(pack, "manifest.json"), JSON.stringify({
    format_version: 2, header: { name: "saved ticks probe", description: "", uuid: "5c1f7a52-4f2e-4a57-9a0b-1765176517aa", version: [1, 0, 0], min_engine_version: [1, 21, 0] },
    modules: [{ type: "script", uuid: "5c1f7a52-4f2e-4a57-9a0b-1765176517ab", version: [1, 0, 0], entry: "scripts/main.js" }],
    dependencies: [{ module_name: "@minecraft/server", version: SCRIPT_API_VERSION }],
  }));
  let bds = await BedrockServer.start({ world, worldSettings: "preserve", behaviorPacks: [pack] });
  const measure = async () => {
    await bds.waitForLog(line => line.includes("SAVED_TICKS {"), 60_000, "saved ticks");
    return jsonLines<Times>(bds.log, "SAVED_TICKS")[0]!;
  };
  try {
    const first = await measure();
    bds = await bds.restart();
    return [first, await measure()];
  } finally { await bds.stop(); }
}

it("releases the parts that were saved pressed when Java does", async () => {
  const work = mkdtempSync(join(tmpdir(), "je2be-saved-ticks-"));
  try {
    const { loaded: javaLoaded, [FAR_ID]: javaFar, ...java } = await javaTimes(join(work, "java")), golden = new URL("./saved-ticks.java.json", import.meta.url);
    // 残り 2 の予約は、起動の直後なので Java でも 1 tick 遅れることがある（6 回に 1 回）。
    expect([62, 63]).toContain(java[EARLY_ID]![0]);
    java[EARLY_ID]![0] = 62;
    // 写す前は空気なので、読み込んだ tick になる。
    java[COPY_ID]![0] = 0;
    const text = `{\n${Object.entries(java).map(([id, times]) => `  ${JSON.stringify(id)}: ${JSON.stringify(times)}`).join(",\n")}\n}\n`;
    if (process.env.JE2BE_RECORD === "1") writeFileSync(golden, text);
    expect(java).toEqual(JSON.parse(readFileSync(golden, "utf8")));
    // 読み込みに掛かる tick は揺れるので、読み込みから数える。
    const delay = javaFar![0]! - javaLoaded![0]!;
    expect(delay).toBeGreaterThan(10);
    expect(delay).toBeLessThanOrEqual(20);

    const [{ loaded, [FAR_ID]: far, ...bedrock }, restarted] = await bedrockTimes(join(work, "java"), work);
    console.log(`saved-ticks far: java ${javaFar![0]} - ${javaLoaded![0]}, bedrock ${far![0]} - ${loaded![0]}`);
    // BE の予約の時刻はワールドの tick なので、過ぎてから読み込むとすぐに戻る。
    expect(loaded![0]).toBeGreaterThanOrEqual(FAR);
    expect(far![0]! - loaded![0]!).toBeLessThanOrEqual(1);
    // BE のフックは糸より先に、的の信号は予約の有無によらず、読み込んだときに戻る。
    for (const id of [HOOK_ID, ...Object.keys(java).filter(id => id.startsWith("target."))]) {
      expect(bedrock[id]![0], id).toBeGreaterThanOrEqual(0);
      expect(bedrock[id]![0], id).toBeLessThan(8);
      bedrock[id]![0] = java[id]![0]!;
    }
    // clone した先の感圧板は、Java では写した予約の tick（元と同じ）に、BE では次の tick に戻る。
    expect(java[COPY_ID]!.slice(1)).toEqual([103, 121]);
    expect(bedrock[COPY_ID]!.slice(1)).toEqual([103, 104]);
    bedrock[COPY_ID] = java[COPY_ID]!;
    expect(bedrock).toEqual(java);
    expect(restarted[KEPT_ID]).toEqual(java[KEPT_ID]);
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 300_000);
