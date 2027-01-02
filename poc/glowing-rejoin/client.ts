// #2256: 発光の残り時間が、プレイヤーの再参加とサーバーの再起動をまたいで残るかを、Java（最小のクライアント）と
// 変換したワールド（接続クライアント）で比べる。擬似プレイヤーは別の個体として戻るため、CI では流さない。
// 続けて、接続クライアントの周りに、読み込まれていてもエンティティが tick しないチャンクがあるかを測る。
// 実行方法は docs/findings/05-コマンドの意味の違い/2256-effect-glowing-rest.md。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Scenario } from "../../packages/bridge/src/scenario/types.ts";
import { prepareClientServers, ProtocolClient } from "../protocol-client.ts";
import { withBot } from "../tellraw-click/java-client.ts";

const bot = "GlowBot", offline = 8000;
const names = ["#give", "#weaker", "#offline", "#longer"];
const attempt = (name: string, effect: string) => `execute store success score ${name} t run effect give ${bot} minecraft:glowing ${effect} true`;
const scenario: Scenario = {
  id: "poc/glowing-rejoin", description: "", actions: [], observe: {scores: ["t"]},
  setup: ["gamerule spawn_mobs false", "scoreboard objectives add t dummy", "scoreboard players set #step t 0"],
  datapack: {
    functionTags: {"minecraft:tick": {values: ["p:tick"]}},
    functions: {
      // BDS has no command for a function of the pack. A score starts one on both sides.
      "p:tick": ["execute if score #step t matches 1 run function p:give", "execute if score #step t matches 2 run function p:back"],
      "p:give": ["scoreboard players set #step t 0", `effect clear ${bot}`, attempt("#give", "600 1")],
      // 6 seconds less than given: longer than what would be left if the 8 seconds without the player counted.
      "p:back": ["scoreboard players set #step t 0", attempt("#weaker", "60 0"), attempt("#offline", "594 1"), attempt("#longer", "601 1")],
    },
  },
};
type Scores = Record<string, number>;
interface Side {
  run(command: string): Promise<unknown>;
  /** The player is in the world while `during` runs. */
  visit(during: () => Promise<void>): Promise<void>;
  restart(): Promise<void>;
  scores(): Promise<Scores>;
}
/** The player leaves and comes back, then does so again over a restart of the server. */
async function play(side: Side): Promise<Scores[]> {
  const found: Scores[] = [];
  const step = async (number: number) => { await side.run(`scoreboard players set #step t ${number}`); await delay(1000); };
  await side.visit(() => step(1));
  await delay(offline);
  await side.visit(async () => { await step(2); found.push(await side.scores()); await step(1); });
  await side.restart();
  await delay(offline);
  await side.visit(async () => { await step(2); found.push(await side.scores()); });
  return found;
}

/** Entities in a row of chunks from the player on, and how many ticks of an effect ran down on each. */
const rowScript = `
import { system, world } from "@minecraft/server";
system.afterEvents.scriptEventReceive.subscribe(async ({id, message}) => {
  if (id !== "probe:row") return;
  const dim = world.getDimension("overworld"), [x, y, z] = message.split(" ").map(Number), row = [];
  for (let chunk = 0; chunk < 16; chunk++) {
    const at = {x: x + chunk * 16, y, z};
    try { const stand = dim.spawnEntity("minecraft:armor_stand", at); stand.addEffect("speed", 1000); row.push({chunk, at, stand}); } catch { row.push({chunk, at}); }
  }
  await system.waitTicks(100);
  console.warn("ROW " + JSON.stringify(row.map(({chunk, at, stand}) => ({chunk, loaded: dim.isChunkLoaded(at), spawned: !!stand,
    selectable: !!stand && !!world.getEntity(stand.id), ticks: stand?.isValid ? 1000 - stand.getEffect("speed").duration : null}))));
});
`;

const servers = await prepareClientServers();
const scratch = mkdtempSync(join(tmpdir(), "je2be-glowing-rejoin-"));
try {
  // These read the server paths when they load.
  const { BedrockServer } = await import("../../packages/bridge/src/bedrock.ts");
  const { buildConvertedWorld } = await import("../../packages/bridge/src/scenario/run.ts");
  const { loadScenarioDatapack, startScenarioJava } = await import("../../packages/bridge/src/scenario/datapack.ts");

  let java = await startScenarioJava(scenario.datapack), javaScores: Scores[];
  try {
    for (const command of scenario.setup!) await java.exec(command);
    await loadScenarioDatapack(java, scenario.datapack!, []);
    javaScores = await play({
      run: command => java.exec(command),
      visit: during => withBot(java, bot, undefined, async () => { await delay(1000); await during(); }),
      restart: async () => { java = await java.restart(); },
      scores: async () => {
        const saved = (await java.dump({scores: true})).scores!.find(({objective}) => objective === "t")!.scores;
        return Object.fromEntries(names.map(name => [name, saved.find(({participant}) => participant === name)!.score]));
      },
    });
  } finally { await java.stop(); }
  console.log("Java", JSON.stringify(javaScores));

  const pack = join(scratch, "row");
  mkdirSync(join(pack, "scripts"), {recursive: true});
  writeFileSync(join(pack, "scripts/main.js"), rowScript);
  writeFileSync(join(pack, "manifest.json"), JSON.stringify({
    format_version: 2, header: {name: "row", description: "", uuid: crypto.randomUUID(), version: [0, 0, 1], min_engine_version: [1, 21, 0]},
    modules: [{type: "script", language: "javascript", uuid: crypto.randomUUID(), version: [0, 0, 1], entry: "scripts/main.js"}],
    dependencies: [{module_name: "@minecraft/server", version: "2.0.0"}],
  }));
  const converted = await buildConvertedWorld(scenario, []);
  let bds = await BedrockServer.start({world: converted.world, worldSettings: "preserve", betaApis: false, behaviorPacks: [pack]});
  try {
    const visit = async (during: (client: ProtocolClient) => Promise<void>) => {
      const client = new ProtocolClient(bot, 0);
      try { await client.join(servers.port()); await delay(1500); await during(client); } finally { client.leave(); }
      await delay(1000);
    };
    const bedrockScores = await play({
      run: command => bds.exec(command.replace(/#\w+/, '"$&"')),
      visit: during => visit(during),
      restart: async () => { bds = await bds.restart(); },
      scores: async () => {
        const {result} = await bds.request<{objective: string; scores: {participant: string; score: number}[]}[]>("scores");
        const saved = result!.find(({objective}) => objective === "t")!.scores;
        return Object.fromEntries(names.map(name => [name, saved.find(({participant}) => participant === name)!.score]));
      },
    });
    console.log("BDS", JSON.stringify(bedrockScores));
    assert.deepEqual(bds.log.filter(line => /Experiment\(s\) active:.*\bgtst\b|\[je2be\].*(?:failed|stopped)/.test(line)), []);

    const rows: unknown[] = [];
    await visit(async client => {
      client.queue("request_chunk_radius", {chunk_radius: 16});
      // Far from the area that the bridge keeps loaded.
      await bds.exec(`tp ${bot} 1000.5 -59 1000.5`);
      await delay(5000);
      bds.console("scriptevent probe:row 1000.5 -59 1000.5");
      const line = await bds.waitForLog(l => l.includes("ROW "), 20_000, "row");
      rows.push(...JSON.parse(line.slice(line.indexOf("ROW ") + 4)) as unknown[]);
    });
    for (const row of rows) console.log(JSON.stringify(row));
    writeFileSync(new URL("./results.client.json", import.meta.url), JSON.stringify({java: javaScores, bedrock: bedrockScores, chunksFromPlayer: rows}, null, 1) + "\n");
    assert.deepEqual(bedrockScores, javaScores);
  } catch (error) {
    console.error(bds.log.slice(-25).join("\n"));
    throw error;
  } finally {
    await bds.stop();
    rmSync(converted.work, {recursive: true, force: true});
  }
} finally {
  rmSync(scratch, {recursive: true, force: true});
  servers.dispose();
}
