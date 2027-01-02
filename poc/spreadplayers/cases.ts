// Java と BE で同じ内容を試すケース（#1941）。地面は y=-61、草ブロック。
export interface Case {
  key: string;
  /** 先に置くブロック：[y, Java の ID, BE の ID（同じなら省略）]。x・z は 12〜52 を埋める */
  layers?: [number, string, string?][];
  center?: [string, string];
  distance: number;
  range: number;
  /** Java の `under`、BE の末尾の maxHeight */
  under?: number;
  /** 散らす豚の数と、繰り返す回数 */
  pigs: number;
  repeat?: number;
  /** BE では乱数でまれに失敗する。成功回数は照合せず、1 回以上の成功だけを見る（#2259、results.bedrock-rates.json） */
  bedrockMayFail?: boolean;
}
const roof: Case["layers"] = [[-50, "stone"]];
const base = { distance: 0, range: 10, pigs: 5 };

export const heights: Case[] = [
  ...[-64, -63, -62, -61, -60, -59, -58].map(under => ({ ...base, key: `floor under ${under}`, under })),
  { ...base, key: "roof", layers: roof },
  ...[-52, -51, -50, -49, -48, -47].map(under => ({ ...base, key: `roof under ${under}`, layers: roof, under })),
  // 屋根と床の隙間が 1 マス・2 マス
  { ...base, key: "gap1 under -59", layers: [[-59, "stone"]], under: -59 },
  { ...base, key: "gap1 under -60", layers: [[-59, "stone"]], under: -60 },
  { ...base, key: "gap2 under -58", layers: [[-58, "stone"]], under: -58 },
  { ...base, key: "gap2 under -59", layers: [[-58, "stone"]], under: -59 },
  { ...base, key: "under 400", under: 400 },
];

// 支えを失って壊れるもの（cactus・ladder）と燃えて消える powder_snow は、1マスでも穴が空くと全員がそこへ散るので、ここでは使わない。
// 全ブロックは blocks.servers.test.ts が、置いた直後に同じ tick で測る
const on = (java: string, bedrock?: string): Case => ({ ...base, key: `on ${java}`, layers: [[-60, java, bedrock]] });
export const surfaces: Case[] = [
  { ...base, key: "in water", layers: [[-61, "water"]] }, { ...base, key: "in lava", layers: [[-61, "lava"]] },
  { ...base, key: "under water -55", layers: [[-60, "water"], [-50, "stone"]], under: -55 },
  { ...base, key: "fire", layers: [[-61, "netherrack"], [-60, "fire"]] },
  ...["glass", "barrier", "oak_leaves", "oak_slab", "oak_fence", "white_carpet", "short_grass", "cobweb", "torch", "light", "structure_void"].map(id => on(id, ({ cobweb: "web", light: "light_block_15" } as Record<string, string>)[id])),
  { ...on("snow", "snow_layer"), key: "on snow layer" },
];

/** 中心の数え方：散った先のマスを集める */
export const centers: Case[] = [["24", "24"], ["24.0", "24.0"], ["24.5", "24.5"], ["24.25", "24.75"], ["24", "24.0"]].map(([x, z]) => ({ key: `center ${x} ${z}`, center: [x!, z!], distance: 0, range: 2, pigs: 100, repeat: 3 }));

/** 間隔と範囲：成功した回数を数える */
export const tight: Case[] = ([[0, 1, 3], [0, 1.5, 3], [1, 1, 3], [0.5, 1, 3], [1, 2, 3], [1.5, 2, 3], [4, 5, 3], [4.5, 5, 3], [5, 5, 3], [6, 5, 3], [9, 10, 3], [10, 10, 3], [20, 10, 2], [30, 10, 2], [3, 5, 10], [3, 5, 20], [5, 5, 50], [5, 5, 1], [50, 10, 1]] as const)
  .map(([distance, range, pigs]) => ({ key: `distance ${distance} range ${range} pigs ${pigs}`, distance, range, pigs, repeat: 10, ...(distance === 3 && pigs === 10 && { bedrockMayFail: true }) }));

export const groups = { heights, surfaces, centers, tight };

export type At = [x: number, y: number, z: number];
/** 乱数で変わる座標を、条件にまとめる。`runs` は [成否, 散った先] */
export function summarize(test: Case, runs: { ok: number | string; at: At[] }[]): unknown {
  const ok = runs.map(run => run.ok), good = runs.filter(run => typeof run.ok === "number" && run.ok > 0);
  const unique = (values: number[]) => [...new Set(values.map(value => Math.round(value * 100) / 100))].sort((a, b) => a - b);
  if (test.key.startsWith("center")) return { ok: ok[0], x: unique(good.flatMap(run => run.at.map(at => at[0]))), z: unique(good.flatMap(run => run.at.map(at => at[2]))) };
  if (test.repeat) {
    const gap = Math.min(...good.flatMap(({ at }) => at.flatMap((a, i) => at.slice(i + 1).map(b => Math.hypot(a[0] - b[0], a[2] - b[2])))));
    const errors = ok.filter(value => typeof value === "string");
    return { ok: good.length, ...(errors.length && { error: errors[0] }), ...(Number.isFinite(gap) && { apart: gap >= test.distance - Math.SQRT2 }) };
  }
  return { ok: ok[0], y: unique(good.flatMap(run => run.at.map(at => at[1]))) };
}
