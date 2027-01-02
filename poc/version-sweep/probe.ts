// 1.20.4 の掃き出し（#2237）で見つけた差を、どの版でも同じ書き方の最小の形で確かめる。定期の実行には入れない。
// 使い方: node poc/version-sweep/probe.ts [1.20.4]（省くと固定版）。結果は results.<版>.json
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JavaServer, paths } from "../../packages/bridge/src/index.ts";
import { acquireServerTestLock } from "../../packages/bridge/src/server-test-lock.ts";

const [version] = process.argv.slice(2);
if (version && !/^\d+\.\d+(?:\.\d+)?$/.test(version)) throw new Error("使い方: node poc/version-sweep/probe.ts [版]");
const old = version !== undefined && version.startsWith("1.");
const rule = (now: string, before: string) => old ? before : now;

const release = await acquireServerTestLock();
try {
  const java = await JavaServer.start({ forceload: [0, 0, 63, 63], ...(version && { runtime: { java: paths.java, serverDirectory: join(paths.servers, "grammars", version, "server") } }) });
  const results: Record<string, number | string> = {};
  const run = (...commands: string[]) => commands.reduce<Promise<unknown>>((before, command) => before.then(() => java.exec(command)), Promise.resolve());
  const score = async (holder: string) => Number(/ has (-?\d+) /.exec(await java.exec(`scoreboard players get ${holder} p`))?.[1]);
  /** 命令の成否と結果の値 */
  const store = async (name: string, command: string) => {
    await run("scoreboard players set #ok p -1", "scoreboard players set #r p -1", `execute store success score #ok p store result score #r p run ${command}`);
    results[name] = `${await score("#ok")}/${await score("#r")}`;
  };
  const wait = async (ticks: number) => { await java.exec(`tick step ${ticks}`); await new Promise((done) => setTimeout(done, ticks * 50 + 400)); };
  try {
    await run("scoreboard objectives add p dummy", `gamerule ${rule("spawn_mobs", "doMobSpawning")} false`, "tick freeze", "fill 0 69 0 47 69 47 stone", "fill 0 70 0 47 76 47 air");

    await store("同じ値の gamerule", `gamerule ${rule("spawn_mobs", "doMobSpawning")} false`);

    await run("difficulty peaceful");
    await store("ピースフルの summon zombie", "summon zombie 2.5 70 2.5");
    await run("difficulty easy");

    await run('summon marker 4.5 70 4.5 {Tags:["m"]}', "team add red");
    await store("marker の team join", "team join red @e[tag=m]");
    await store("marker を team=red で選ぶ", "execute if entity @e[tag=m,team=red]");

    await run('summon pig 6.5 70 6.5 {Tags:["v"],NoAI:1b,Passengers:[{id:"minecraft:cow",NoAI:1b,Tags:["rider"]}]}', "tp @e[tag=rider] 9.5 70 6.5");
    await store("乗客を tp した後も乗っている", "execute if data entity @e[tag=v,limit=1] Passengers[0]");

    for (const [name, block] of [["看板", "oak_sign"], ["水に沈んだ葉", "oak_leaves[persistent=true,waterlogged=true]"]] as const) {
      await run("setblock 20 70 20 " + block);
      for (const map of ["world_surface", "motion_blocking", "motion_blocking_no_leaves", "ocean_floor"]) {
        await run(`execute positioned 20.5 0 20.5 positioned over ${map} run summon marker ~ ~ ~ {Tags:["h"]}`);
        await store(`${name}の ${map} の高さ`, "data get entity @e[tag=h,limit=1] Pos[1]");
        await run("kill @e[tag=h]");
      }
      await run("setblock 20 70 20 air");
    }

    for (const block of ["snow", "white_carpet", "powder_snow", "stone_slab", "short_grass"]) {
      await run('summon armor_stand 2.5 70 40.5 {Tags:["s"]}', `fill 24 70 24 40 70 40 ${block}`);
      await store(`${block} だけの所への spreadplayers`, "spreadplayers 32 32 0 7 false @e[tag=s]");
      await store(`${block} への spreadplayers の高さ（10 倍）`, "data get entity @e[tag=s,limit=1] Pos[1] 10");
      await run("kill @e[tag=s]", "fill 24 70 24 40 70 40 air");
    }

    await run('summon cow 12.5 70 6.5 {Tags:["n"],NoAI:1b,Health:5f}', "data remove entity @e[tag=n,limit=1] Health");
    await store("Health を data remove した後の Health", "data get entity @e[tag=n,limit=1] Health");
    await run('summon arrow 12.5 74 9.5 {Tags:["a"],NoGravity:1b,Owner:[I;1,2,3,4]}', "data remove entity @e[tag=a,limit=1] Owner");
    await store("Owner を data remove した後も残る", "execute if data entity @e[tag=a,limit=1] Owner");

    await run('summon armor_stand 14.5 70 6.5 {Tags:["f"],Fire:3s}', "tick unfreeze");
    await new Promise((done) => setTimeout(done, 1500));
    await store("火が消えた後の Fire", "data get entity @e[tag=f,limit=1] Fire");
    await run("tick freeze");

    await run("fill 30 69 2 46 69 12 stone");
    for (const [name, source] of [["at", "at 36.5 70 4.5"], ["by", "by @e[tag=src,limit=1]"], ["by・from", "by @e[tag=src,limit=1] from @e[tag=far,limit=1]"], ["generic の by", "generic"]] as const) {
      const type = source === "generic" ? "generic by @e[tag=src,limit=1]" : `mob_attack ${source}`;
      await run('summon cow 34.5 70 4.5 {Tags:["k"]}', 'summon armor_stand 36.5 70 4.5 {Tags:["src"]}', 'summon armor_stand 32.5 70 4.5 {Tags:["far"]}', "effect give @e[tag=k] slowness 1000 20");
      await wait(5);
      await run(`damage @e[tag=k,limit=1] 1 ${type}`);
      await wait(8);
      await store(`damage … ${name} の後の x（100 倍、元は 3450）`, "data get entity @e[tag=k,limit=1] Pos[0] 100");
      await run("kill @e[tag=k]", "kill @e[tag=src]", "kill @e[tag=far]");
      await wait(25);
    }
    await run('summon end_crystal 44.5 70 20.5 {Tags:["c"]}');
    await store("エンドクリスタルへの on_fire", "damage @e[tag=c,limit=1] 1 on_fire");

    await run('summon area_effect_cloud 4.5 70 30.5 {Tags:["cloud"]}');
    await wait(2);
    await store("何も指定しない雲が 2 tick 後に残る", "execute if entity @e[tag=cloud]");
    await wait(20);
    await store("何も指定しない雲が 22 tick 後に残る", "execute if entity @e[tag=cloud]");

    await run('summon marker 0.0 70 0.0 {Tags:["r"],Rotation:[37.5f,22.5f]}', 'execute as @e[tag=r] at @s positioned ^ ^ ^40 run summon marker ~ ~ ~ {Tags:["l"]}');
    await store("^ ^ ^40 の x（100,000 倍）", "data get entity @e[tag=l,limit=1] Pos[0] 100000");
    await store("^ ^ ^40 の z（100,000 倍）", "data get entity @e[tag=l,limit=1] Pos[2] 100000");

    await run("summon block_display 2.5 70 34.5 {Tags:[\"d\"],transformation:{translation:[0f,0f,0f],scale:[1f,1f,1f],left_rotation:[0.1f,0.2f,0.3f,0.4f],right_rotation:[0f,0f,0f,1f]}}");
    await store("長さが 1 でない四元数の left_rotation[0]（10,000 倍）", "data get entity @e[tag=d,limit=1] transformation.left_rotation[0] 10000");
  } finally { await java.stop(); }
  const name = version ?? (JSON.parse(readFileSync(join(import.meta.dirname, "../../tools/servers.json"), "utf8")) as { java: { version: string } }).java.version;
  writeFileSync(join(import.meta.dirname, `results.${name}.json`), JSON.stringify({ version: name, results }, null, 2) + "\n");
  for (const [key, value] of Object.entries(results)) console.log(`${key}: ${value}`);
} finally { release(); }
