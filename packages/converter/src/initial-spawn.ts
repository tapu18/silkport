// 初期スポーンが固体ブロックの中にあるとき、Java がプレイヤーを立たせる高さを求める（#1766）。
// Java は体が入る高さまで持ち上げるが、BE はその座標に置いたプレイヤーを床の中から落とす。
// 規則とブロックの分類は packages/bridge/src/initial-spawn.servers.test.ts が Java の実測と照合する。
import { join } from "node:path";
import { blockAt, child, currentId, type BlockState } from "@je2be/core";
import { readGzipNbt, type JavaWorld } from "./java-world.ts";

export interface RaisedSpawn {
  source: string;
  /** Java の保存値 */
  pos: [number, number, number];
  /** Java でプレイヤーが立つ高さ。BE の SpawnY */
  y: number;
}

/** オーバーワールド以外に保存された初期スポーン。BE の初期スポーンはディメンションを持たない（#938） */
export interface ForeignSpawn {
  source: string;
  dimension: string;
  pos?: [number, number, number];
}

/** 状態によらず、ブロックの中央に立つプレイヤーとぶつからないブロック */
const PASSABLE = new RegExp(`^(?!potted_)(?:${[
  "(?:.+_)?air|water|lava|bubble_column|fire|soul_fire|nether_portal|end_portal|end_gateway|structure_void|light|moving_piston|cobweb|powder_snow",
  ".+_(?:button|door|sapling|pressure_plate|tulip|sign|banner|torch|coral|coral_fan|coral_wall_fan|dry_grass)|(?:.+_)?rail|torch|ladder|lever|tripwire|tripwire_hook|redstone_wire",
  "short_grass|tall_grass|fern|large_fern|bush|firefly_bush|dead_bush|sweet_berry_bush|rose_bush|red_shrub|seagrass|tall_seagrass|kelp|kelp_plant|vine|(?:cave|twisting|weeping)_vines(?:_plant)?|glow_lichen|sculk_vein|resin_clump|leaf_litter|pale_hanging_moss|nether_sprouts|(?:hanging|crimson|warped)_roots|spore_blossom|frogspawn|small_dripleaf|big_dripleaf_stem|sugar_cane|mangrove_propagule",
  "dandelion|golden_dandelion|poppy|blue_orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|torchflower|torchflower_crop|sunflower|lilac|peony|pitcher_plant|pink_petals|wildflowers|cactus_flower|(?:open|closed)_eyeblossom|(?:brown|red)_mushroom|(?:crimson|warped)_fungus",
  "wheat|carrots|potatoes|beetroots|nether_wart|(?:attached_)?(?:melon|pumpkin)_stem",
].join("|")})$`);

/** ブロックの中央に立つプレイヤーとぶつかる範囲（ブロックの下端からの高さ）。ぶつからなければ undefined。省かれた状態は既定値とみなす。 */
export function centerCollision({ name, properties: p }: BlockState): { bottom: number; top: number } | undefined {
  const id = currentId(name, "1.20").replace(/^minecraft:/, "");
  if (/_wall_hanging_sign$/.test(id)) return { bottom: 0.875, top: 1 };
  if (PASSABLE.test(id)) return undefined;
  if (/_trapdoor$/.test(id)) return p.open === "true" ? undefined : p.half === "top" ? { bottom: 0.8125, top: 1 } : { bottom: 0, top: 0.1875 };
  if (/_fence_gate$/.test(id)) return p.open === "true" ? undefined : { bottom: 0, top: 1.5 };
  if (/_(?:fence|wall)$/.test(id)) return { bottom: 0, top: 1.5 };
  if (id === "piston_head" && p.facing === "down" && p.short !== "true") return { bottom: 0, top: 1.25 };
  if (id === "snow" && (p.layers ?? "1") === "1" || id === "cake" && p.bites === "6" || id === "pitcher_crop" && p.half === "upper"
    || id === "pale_moss_carpet" && p.bottom === "false") return undefined;
  if (id === "small_amethyst_bud" && p.facing !== undefined && p.facing !== "up") return p.facing === "down" ? { bottom: 0.8125, top: 1 } : undefined;
  return { bottom: 0, top: 1 };
}

const PLAYER_HEIGHT = 1.8;
const isLiquid = (block: BlockState | undefined) => /^minecraft:(?:water|lava)$/.test(block?.name ?? "");

/**
 * y に立つ体が固体とぶつかるときだけ、Java がプレイヤーを置く高さを返す。
 * Java は水と溶岩も避けて上がるので、上がる途中ではそれも数える。
 */
export function raisedSpawnHeight(y: number, at: (y: number) => BlockState | undefined): number | undefined {
  const hits = (feet: number) => [-1, 0, 1].some(offset => {
    const block = at(feet + offset), shape = block && centerCollision(block);
    return !!shape && offset + shape.top > 0 && offset + shape.bottom < PLAYER_HEIGHT;
  });
  if (!hits(y)) return undefined;
  let feet = y;
  do feet++; while (hits(feet) || isLiquid(at(feet)) || isLiquid(at(feet + 1)));
  return feet;
}

const OVERWORLD = "minecraft:overworld";
type Level = ReturnType<typeof child>;

function modernSpawn(level: Level): { dimension: string; pos?: [number, number, number] } | undefined {
  const spawn = child(level, "spawn"), saved = child(spawn, "pos"), dimension = child(spawn, "dimension");
  if (!spawn) return undefined;
  return {
    dimension: dimension?.type === "string" ? dimension.value : OVERWORLD,
    ...(saved?.type === "intArray" && saved.value.length === 3 && { pos: [saved.value[0]!, saved.value[1]!, saved.value[2]!] }),
  };
}

export function collectForeignSpawn(level: Level): ForeignSpawn | undefined {
  const spawn = modernSpawn(level);
  return spawn && spawn.dimension !== OVERWORLD ? { source: "level.dat Data.spawn.dimension", ...spawn } : undefined;
}

/** level.dat の初期スポーン。オーバーワールド以外にあれば undefined */
function savedSpawn(level: Level): Pick<RaisedSpawn, "source" | "pos"> | undefined {
  const spawn = modernSpawn(level);
  if (spawn) return spawn.dimension === OVERWORLD && spawn.pos ? { source: "level.dat Data.spawn.pos", pos: spawn.pos } : undefined;
  const [x, y, z] = ["SpawnX", "SpawnY", "SpawnZ"].map(key => child(level, key)?.value);
  return typeof x === "number" && typeof y === "number" && typeof z === "number" ? { source: "level.dat Data.SpawnY", pos: [x, y, z] } : undefined;
}

export function collectRaisedSpawn(world: JavaWorld): RaisedSpawn | undefined {
  const spawn = savedSpawn(child(readGzipNbt(join(world.dir, "level.dat")), "Data"));
  if (!spawn) return undefined;
  const [x, y, z] = spawn.pos;
  const chunk = world.chunk(OVERWORLD, Math.floor(x / 16), Math.floor(z / 16));
  const raised = chunk && raisedSpawnHeight(y, at => blockAt(chunk, x, at, z));
  return raised === undefined ? undefined : { ...spawn, y: raised };
}
