// 記録した手を、関数が同じ tick の中で自分を N 回呼んで戻すシナリオ（#1771）。
//
// marker の `data` に積んだ手を 1 つずつ取り出し、ブロックと 6 個の interaction を 1 マス動かす。動く先に人がいれば、
// 位置を marker に写して計算し、押し出す。1 手ごとに marker の召喚と kill、NBT の読み書き、スコアの演算が続く。
// 手はすべて上向きにしてあり、人を乗せた場合は一番上まで一緒に運ばれる。どこかで順序が崩れると、高さとスコアが Java と変わる。
import type { PlaytestButton } from "../playtest.ts";
import type { Checkpoint, RepresentativeMap, Section } from "../representative-map/run.ts";
import { javaAction, javaTicks } from "../scenario/run.ts";
import type { Vec3 } from "../scenario/types.ts";
import { waitBedrockTicks } from "../poc-kit.ts";

export const rider = "RewindRider";
/** 動かすブロックの最初の位置。 */
const start: Vec3 = [30, -58, 30];
const walk = -60;
/** 飾りの表示エンティティの数。配布ワールドと同じように、仕掛けと関係のないエンティティを置く。 */
const decorations = 400;

/** 手の名前と、動く向き。 */
const faces = [["up", 0, 1, 0], ["down", 0, -1, 0], ["east", 1, 0, 0], ["west", -1, 0, 0], ["south", 0, 0, 1], ["north", 0, 0, -1]] as const;
const at = (x: number, y: number, z: number) => [x, y, z].map(n => n ? `~${n}` : "~").join(" ");
const marker = (position: string, ...tags: string[]) => `summon minecraft:marker ${position} {Tags:["rw_temp",${tags.map(tag => `"${tag}"`).join(",")}]}`;
const math = (left: string, operator: string, right: string) => `scoreboard players operation ${left} rw ${operator} ${right} rw`;
const axes = ["x", "y", "z"] as const;
const face = (id: string) => `if data storage rw:s {face:"${id}"}`;

const functions: Record<string, string[]> = {
  "rw:tick": ["execute if score #press rw matches 1.. run function rw:press"],
  "rw:press": [
    "scoreboard players operation #left rw = #press rw",
    "scoreboard players set #press rw 0",
    "tag @a remove rw_standing",
    "execute as @a at @s anchored eyes positioned ^ ^ ^ if entity @s[distance=1.4..] run tag @s add rw_standing",
    "function rw:rewind",
    "scoreboard players add #done rw 1",
  ],
  "rw:rewind": [
    "execute as @e[type=minecraft:marker,tag=rw_core] at @s run function rw:step",
    "scoreboard players remove #left rw 1",
    "execute if score #left rw matches 1.. run function rw:rewind",
  ],
  "rw:step": [
    'data modify storage rw:s face set value "none"',
    "execute if data entity @s data.log[0] run data modify storage rw:s face set from entity @s data.log[-1]",
    // 動く先がふさがっていれば動かさない。
    ...faces.flatMap(([id, x, y, z]) => [
      `execute ${face(id)} positioned ${at(x, y, z)} unless block ~ ~ ~ minecraft:air run data modify storage rw:s face set value "none"`,
      `execute ${face(id)} positioned ${at(x, y, z)} if entity @e[type=minecraft:block_display,tag=rw_lock,distance=..0.01] run data modify storage rw:s face set value "none"`,
      `execute ${face(id)} positioned ${at(x, y, z)} if entity @e[type=minecraft:glow_item_frame,distance=..0.48] run data modify storage rw:s face set value "none"`,
    ]),
    'execute unless data storage rw:s {face:"none"} positioned ~ ~-0.5 ~ run tag @e[type=minecraft:interaction,tag=rw_side,distance=..0.01] add rw_moving',
    ...faces.map(([id, x, y, z]) => `execute ${face(id)} positioned ${at(x, y, z)} run function rw:move/${id}`),
    ...faces.map(([id]) => `execute ${face(id)} at @s as @a[tag=rw_standing,distance=..3.4] run function rw:push/${id}`),
    ...faces.map(([id]) => `execute ${face(id)} at @s as @e[type=minecraft:item,distance=..1.9] run tp @s ~ ~1 ~`),
    'execute unless data storage rw:s {face:"none"} run data remove entity @s data.log[-1]',
    'execute unless data storage rw:s {face:"none"} run function rw:count',
  ],
  // 実行者は芯の marker、位置は動く先のブロックの中心。
  ...Object.fromEntries(faces.map(([id, x, y, z]) => [`rw:move/${id}`, [
    ...faces.map(([side, dx, dy, dz]) => `execute positioned ${at(dx / 1024, -0.5 + dy / 1024, dz / 1024)} run tp @e[type=minecraft:interaction,tag=rw_${side},tag=rw_moving] ~ ~ ~`),
    "tp @s ~ ~ ~",
    `clone ${at(-x, -y, -z)} ${at(-x, -y, -z)} ~ ~ ~ replace move`,
    "tag @e[type=minecraft:interaction,tag=rw_moving] remove rw_moving",
    "particle minecraft:crit ~ ~ ~ 0.25 0.25 0.25 0 5 normal",
    "playsound minecraft:block.stone.place block @a ~ ~ ~ 1 2 0",
  ]])),
  // 実行者は人、位置は動いた後のブロックの中心。人が、動く先の範囲の中にいるときだけ押し出す。
  ...Object.fromEntries(faces.map(([id, x, y, z]) => [`rw:push/${id}`, [
    "kill @e[type=minecraft:marker,tag=rw_range]",
    ...([[0, 0, 0], ...faces.map(([, dx, dy, dz]) => [dx * 1.6, dy * 2.8, dz * 1.6])] as const).map(([dx, dy, dz], i) =>
      marker(at(x + dx!, y + dy! - 0.5, z + dz!), "rw_range", ...i ? [] : ["rw_center"])),
    "execute at @s as @e[type=minecraft:marker,tag=rw_range,sort=nearest,limit=1] if entity @s[tag=rw_center] run summon minecraft:marker ~ ~ ~ {Tags:[\"rw_temp\",\"rw_range\",\"rw_goal\"]}",
    ...axes.flatMap((axis, i) => [x, y, z][i] ? [`data modify entity @e[type=minecraft:marker,tag=rw_goal,limit=1] Pos[${i}] set from entity @e[type=minecraft:marker,tag=rw_center,limit=1] Pos[${i}]`] : []),
    "execute at @e[type=minecraft:marker,tag=rw_goal] run tp @s ~ ~ ~",
    "execute if entity @e[type=minecraft:marker,tag=rw_goal] at @s run function rw:settle",
    "kill @e[type=minecraft:marker,tag=rw_range]",
  ]])),
  // 運んだ人の体の両端をスコアに写し、重なるブロックごとに marker を置いて調べる。
  "rw:settle": [
    "kill @e[type=minecraft:marker,tag=rw_body]",
    marker("~-0.299 ~0.001 ~-0.299", "rw_body", "rw_low"),
    marker("~0.299 ~1.799 ~0.299", "rw_body", "rw_high"),
    ...["low", "high"].flatMap(end => axes.map((axis, i) => `execute store result score #${end}_${axis} rw run data get entity @e[type=minecraft:marker,tag=rw_${end},limit=1] Pos[${i}] 32`)),
    ...axes.flatMap(axis => [math(`#cell_${axis}`, "=", `#low_${axis}`), math(`#span_${axis}`, "=", `#high_${axis}`), math(`#cell_${axis}`, "/=", "#32"), math(`#span_${axis}`, "/=", "#32"), math(`#span_${axis}`, "-=", `#cell_${axis}`)]),
    "kill @e[type=minecraft:marker,tag=rw_cell]",
    ...[0, 1].flatMap(x => [0, 1].flatMap(y => [0, 1].map(z =>
      `execute if score #span_x rw matches ${x}.. if score #span_y rw matches ${y}.. if score #span_z rw matches ${z}.. at @e[type=minecraft:marker,tag=rw_low] align xyz run ${marker(at(x + 0.5, y + 0.5, z + 0.5), "rw_cell")}`))),
    "scoreboard players set #blocked rw 0",
    "execute as @e[type=minecraft:marker,tag=rw_cell] at @s unless block ~ ~ ~ minecraft:air run scoreboard players set #blocked rw 1",
    "execute as @e[type=minecraft:marker,tag=rw_cell] at @s run function rw:cell",
    "execute if score #blocked rw matches 1 run scoreboard players add #stuck rw 1",
    "scoreboard players add #pushed rw 1",
    "kill @e[type=minecraft:marker,tag=rw_body]",
    "kill @e[type=minecraft:marker,tag=rw_cell]",
  ],
  "rw:cell": [
    ...axes.map((axis, i) => `execute store result score #at_${axis} rw run data get entity @s Pos[${i}] 32`),
    ...axes.flatMap(axis => [math(`#gap_${axis}`, "=", `#high_${axis}`), math(`#gap_${axis}`, "-=", `#at_${axis}`)]),
    ...faces.map(([id, x, y, z]) => `execute if block ${at(x, y, z)} minecraft:piston_head[facing=${id},short=false] run scoreboard players set #blocked rw 1`),
    "scoreboard players add #cells rw 1",
  ],
  "rw:count": [
    "execute as @e[type=minecraft:marker,tag=rw_core] store result score #log rw run data get entity @s data.log",
    "scoreboard players add #moved rw 1",
    "execute store result storage rw:s left int 1 run scoreboard players get #log rw",
  ],
};

/** 押すたびに `counts` の回数ずつ手を戻す。`ride` なら、ブロックの上に人を乗せる。 */
export function rewindBurstMap(counts: readonly number[], ride: boolean): RepresentativeMap {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (start[1] + total > 300) throw new Error("手の数が高さの上限を超えます");
  const sizes = [...new Set(counts)];
  const buttons = sizes.map((count, i): PlaytestButton => ({ label: `${count} 手戻す`, pos: [4 + i * 3, walk, 5], facing: "south" }));
  const [x, y, z] = start, center = `${x + 0.5} ${y + 0.5} ${z + 0.5}`;
  const checkpoint = (id: string, moved: number): Checkpoint => ({
    id,
    observe: {
      scores: ["rw"], storage: ["rw:s"], entityTags: ["rw_side", "rw_temp"],
      blocks: [{ from: start }, { from: [x, y + moved, z], to: [x, y + moved + 1, z] }],
    },
    required: ["scores.rw", "storage", "entities", "blocks"],
  });
  // 人の足の高さを、最後にスコアへ写す。
  const height = `execute as ${rider} store result score #rider rw run data get entity @s Pos[1] 1`;
  const readHeight: Section["steps"][number] = { input: {
    java: async java => { await javaAction(java, { run: height }, []); await javaTicks(java, 2); },
    bedrock: async bds => {
      const result = await bds.exec(`execute as ${rider} at @s if block ~ ~-1 ~ gold_block run scoreboard players set #rider rw ${y + total + 1}`);
      if (!result.ok) throw new Error(`bedrock: ${JSON.stringify(result)}`);
      await waitBedrockTicks(bds, 2);
    },
  } };
  const mount = `tp ${rider} ${x}.5 ${y + 1} ${z}.5`;
  let moved = 0;
  const steps = counts.flatMap((count, i): Section["steps"] => {
    moved += count;
    return [{ button: buttons[sizes.indexOf(count)]!, ticks: 25 }, { ticks: 10 }, ...i < counts.length - 1 ? [{ checkpoint: checkpoint(`press-${i + 1}`, moved) }] : []];
  });
  return {
    ...ride ? { carpet: true, players: [rider] } : {},
    spawn: [6, walk, 8],
    setup: [
      "scoreboard objectives add rw dummy", "scoreboard players set #press rw 0", "scoreboard players set #32 rw 32",
      ...Array.from({ length: decorations }, (_, i) =>
        `summon minecraft:block_display ${40 + i % 20} ${-55 + Math.floor(i / 100)} ${40 + Math.floor(i / 20) % 5} {Tags:["rw_decoration"],block_state:{Name:"minecraft:stone"}}`),
      `setblock ${start.join(" ")} minecraft:gold_block`,
      `summon minecraft:marker ${center} {Tags:["rw_core"],data:{log:[${Array.from({ length: total }, () => '"up"').join(",")}]}}`,
      ...faces.map(([side, dx, dy, dz]) => `summon minecraft:interaction ${x + 0.5 + dx / 1024} ${y + dy / 1024} ${z + 0.5 + dz / 1024} {Tags:["rw_side","rw_${side}"],width:0.999f,height:0.999f}`),
    ],
    sections: [{
      id: "rewind-burst",
      bounds: { from: [2, -61, 2], to: [62, 310, 62] },
      setup: [],
      datapack: { functions, functionTags: { "minecraft:tick": { values: ["rw:tick"] } } },
      commandBlocks: sizes.map((count, i) => ({ pos: [4 + i * 3, walk, 4] as Vec3, kind: "impulse", facing: "north", alwaysActive: false, command: `scoreboard players set #press rw ${count}` })),
      buttons,
      ...ride ? { prepare: {
        java: async java => { await javaAction(java, { run: mount }, []); await javaTicks(java, 5); },
        bedrock: async bds => {
          const result = await bds.exec(mount);
          if (!result.ok || result.result?.successCount !== 1) throw new Error(`bedrock: ${JSON.stringify(result)}`);
          await waitBedrockTicks(bds, 5);
        },
      } } : {},
      start: checkpoint("before", 0),
      steps: [...steps, ...ride ? [readHeight] : []],
      finish: checkpoint("after", total),
    }],
  };
}
