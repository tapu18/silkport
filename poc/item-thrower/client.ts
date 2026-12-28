// #1796: 変換したワールドに接続クライアントが参加し、捨てるキーで投げたアイテムの Thrower を、最初に見る tick の関数で読めるかを
// Java の記録（scenarios/convert/item-thrower.java.json）と照合する。擬似プレイヤーの投げ方では、通知より先に見る tick がない。CI では流さない。
// 実行方法は docs/findings/37-名前-タグ-火-接地とフラグの仮想-NBT-381/1796-item-thrower.md。
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { Scenario } from "../../packages/bridge/src/scenario/types.ts";
import { prepareClientServers } from "../protocol-client.ts";
import { CraftClient } from "../recipe-crafted/craft-client.ts";

const read = (file: string) => JSON.parse(readFileSync(new URL(`../../scenarios/convert/${file}`, import.meta.url), "utf8"));
const scenario = {...read("item-thrower.json"), id: "convert/item-thrower"} as Scenario;
const golden = read("item-thrower.java.json").state.scores.t as Record<string, number>;
const keys = ["#thrown_has", "#thrown_same", "#thrown_origin", "#thrown_delay", "#thrown_delay_10"];
const expected = Object.fromEntries(keys.map(key => [key, golden[key]]));

const servers = await prepareClientServers();
const client = new CraftClient("Probe");
const { BedrockServer } = await import("../../packages/bridge/src/bedrock.ts");
const { buildConvertedWorld } = await import("../../packages/bridge/src/scenario/run.ts");
let converted: Awaited<ReturnType<typeof buildConvertedWorld>> | undefined, bds: InstanceType<typeof BedrockServer> | undefined;
try {
  converted = await buildConvertedWorld(scenario, []);
  const server = bds = await BedrockServer.start({world: converted.world, worldSettings: "preserve", betaApis: false});
  await server.waitForLog(line => line.includes("[je2be] initialized"), 30_000, "init");
  await client.join(servers.port());
  await server.exec("gamemode survival Probe");
  let failed = 0;
  for (const [yaw, pitch] of [[0, 0], [135, 0], [270, -45], [30, 60], [0, 90]]) {
    await server.exec("kill @e[type=item]");
    await server.exec(`tp Probe 8.5 -60 8.5 ${yaw} ${pitch}`);
    await server.exec("clear Probe");
    for (const key of keys) await server.exec(`scoreboard players set "${key}" t -9`);
    await server.exec("give Probe stick 3");
    await delay(700);
    client.dropKey(0, 3);
    await delay(1000);
    const {result} = await server.request<{objective: string; scores: {participant: string; score: number}[]}[]>("scores");
    const scores = new Map(result?.find(({objective}) => objective === "t")?.scores.map(({participant, score}) => [participant, score]));
    const got = Object.fromEntries(keys.map(key => [key, scores.get(key)]));
    const same = JSON.stringify(got) === JSON.stringify(expected);
    if (!same) failed++;
    console.log(same ? "ok" : "NG", `yaw ${yaw}, pitch ${pitch}`, JSON.stringify(got));
  }
  assert.equal(failed, 0, "differs from Java");
} catch (error) {
  console.error(bds?.log.slice(-20).join("\n"));
  throw error;
} finally {
  client.leave();
  await bds?.stop();
  if (converted) rmSync(converted.work, {recursive: true, force: true});
  servers.dispose();
}
