import { rmSync } from "node:fs";
import { expect, it } from "vitest";
import { BedrockServer } from "@je2be/bridge";
import { INIT_LOG_MARK } from "@je2be/converter";
import { buildConvertedWorld } from "../../bridge/src/scenario/run.ts";

// 防具立てと marker の縦の向きが、チャンクの読み込み直しの後も残ること（#603）。ランタイムが付けた角度と、BE のコマンドが後から付けた角度の両方を見る。
// 再起動の後は scenarios/datapack/stand-pitch.json が見る。

const pitches = { stand: -60, small: 5, native: 45, marker: -35 };
const X = 1008;
const names = Object.keys(pitches) as (keyof typeof pitches)[];

it("keeps the pitch of armor stands and markers over a chunk reload", async () => {
  const converted = await buildConvertedWorld({
    id: "test/stand-pitch-reload", description: "pitch over a chunk reload", actions: [], observe: {},
    setup: ["scoreboard objectives add n dummy"],
    datapack: { functionTags: { "minecraft:tick": { values: ["t:tick"] } }, functions: {
      "t:tick": ["execute if score #do n matches 1 run function t:place", "execute if score #do n matches 2 run function t:turn", "scoreboard players set #do n 0", "execute store result score #there n if entity @e[tag=stand]",
        ...names.map(name => `execute store result score #${name} n run data get entity @e[tag=${name},limit=1] Rotation[1] 100`)],
      // Near the origin the entities stayed loaded without a ticking area.
      "t:place": names.map((name, i) => `summon ${name === "marker" ? "marker" : "armor_stand"} ${X + 4 + 2 * i}.5 -60 ${X + 4}.5 {NoGravity:1b,Rotation:[0f,20f],Tags:["${name}"]}`),
      "t:turn": [...names.map(name => `rotate @e[tag=${name},limit=1] 30 ${name === "native" ? -70 : pitches[name]}`)],
    } },
  }, []);
  try {
    const bds = await BedrockServer.start({ world: converted.world, worldSettings: "preserve" });
    try {
      const has = async (name: string, value: number) => (await bds.exec(`scoreboard players test #${name} n ${value} ${value}`)).result?.successCount === 1;
      const until = (name: string, value: number) => expect.poll(() => has(name, value), { timeout: 30_000, message: `${name} is ${value}` }).toBe(true);
      await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
      const area = () => bds.exec(`tickingarea add ${X} 0 ${X} ${X + 15} 0 ${X + 15} pitch_reload`);
      await area();
      await expect.poll(async () => (await bds.request<boolean>("loaded", { pos: [X + 4, -60, X + 4], dimension: "overworld" })).result, { timeout: 30_000 }).toBe(true);
      await bds.exec("scoreboard players set #do n 1");
      await until("there", 1);
      await bds.exec("scoreboard players set #do n 2");
      await until("native", -7000);
      expect((await bds.exec(`tp @e[tag=native] ${X + 8}.5 -60 ${X + 4}.5 30 45`)).result?.successCount).toBe(1);
      const kept = async () => { for (const name of names) await until(name, pitches[name] * 100); };
      await kept();
      for (let round = 0; round < 2; round++) {
        await bds.exec("tickingarea remove pitch_reload");
        await until("there", 0);
        await area();
        await until("there", 1);
        await kept();
        // Several ticks later as well, when Bedrock alone would have turned them back.
        await new Promise(resolve => setTimeout(resolve, 1_000));
        for (const name of names) expect(await has(name, pitches[name] * 100), `${name} after reload ${round}`).toBe(true);
      }
      expect(bds.log.filter(line => /tick stopped|STORE_FAILED/.test(line))).toEqual([]);
    } finally { await bds.stop(); }
  } finally { rmSync(converted.work, { recursive: true, force: true }); }
});
