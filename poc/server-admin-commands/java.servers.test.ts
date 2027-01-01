// #389: サーバーの管理と開発のための命令が、Java（26.3 で記録、26.4.1 で同じ結果）の関数とコマンドブロックで使えるか、使えるときに何が起きるかを記録する。
// JE2BE_SERVER_ADMIN_RECORD=1 で results.java.json を書き直す（台帳の上書きの根拠）。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { JavaServer } from "@je2be/bridge";
import { guarded, open, privileged } from "./forms.ts";

const file = new URL("./results.java.json", import.meta.url);

function pack(work: string, name: string, files: Record<string, string>): string {
  const all = { "pack.mcmeta": JSON.stringify({ pack: { description: name, min_format: 121, max_format: 121 } }), ...files };
  for (const [path, text] of Object.entries(all)) {
    const target = join(work, name, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return join(work, name);
}
const count = (name: string) => `scoreboard players add ${name} r 1\n`;

it("records where the administration commands run and what reload and datapack do", async () => {
  const work = mkdtempSync(join(tmpdir(), "je2be-server-admin-"));
  const forms = [...privileged, ...open];
  const main = pack(work, "main", {
    "data/minecraft/tags/function/load.json": JSON.stringify({ values: ["a:load"] }),
    "data/a/function/load.mcfunction": `scoreboard objectives add r dummy\n${count("load")}`,
    "data/a/function/marker.mcfunction": count("marker"),
    "data/a/function/later.mcfunction": count("later"),
    "data/a/function/reload.mcfunction": "schedule function a:later 20t\nreload\nscoreboard players operation loadInside r = load r\nfunction a:marker\n",
    "data/a/function/disable.mcfunction": 'datapack disable "file/extra"\nfunction b:f\n',
    ...Object.fromEntries(forms.map((form, i) => [`data/a/function/form/${i}.mcfunction`, `${guarded(form)}\n`])),
  });
  const extra = pack(work, "extra", {
    "data/minecraft/tags/function/load.json": JSON.stringify({ values: ["b:load"] }),
    "data/b/function/load.mcfunction": `scoreboard objectives add r dummy\n${count("extraLoad")}`,
    "data/b/function/f.mcfunction": count("extraFunction"),
  });
  const results: Record<string, unknown> = {};
  const java = await JavaServer.startCarpet({ datapacks: [main, extra], enableCommandBlock: true });
  try {
    const exec = async (command: string) => (await java.exec(command)).trim();
    const score = async (name: string) => Number(/has (-?\d+)/.exec(await exec(`scoreboard players get ${name} r`))?.[1] ?? 0);
    const scores = async (...names: string[]) => Object.fromEntries(await Promise.all(names.map(async name => [name, await score(name)])));
    await exec("gamerule spawn_mobs false");
    await java.spawnFakePlayer("Probe", [8.5, -59, 8.5]);

    // 1. 関数に書いたとき、関数が読み込まれるか
    const failed = new Set(java.log.flatMap(line => /Failed to load function a:form\/(\d+)/.exec(line)?.[1] ?? []));
    const functions = Object.fromEntries(forms.map((form, i) => [form, !failed.has(String(i))]));
    results.functions = functions;

    // 2. コマンドブロックに書いたときの SuccessCount
    const blocks: Record<string, number> = {};
    for (const form of ["op Probe", "kick Probe", "stop", "save-all", "whitelist on", "debug start", "list", "seed", "help list", "version", "datapack list"]) {
      await exec("setblock 4 -58 4 air");
      await exec(`setblock 4 -58 4 command_block{auto:1b,Command:${JSON.stringify(form)}}`);
      await java.waitGameTicks(3);
      const text = await exec("data get block 4 -58 4");
      blocks[form] = Number(/SuccessCount: (\d+)/.exec(text)?.[1]);
    }
    results.commandBlocks = blocks;

    // 3. 成否と結果の値。seed は値が乱数なので、サーバーの表示の下位 32 bit と同じかだけを残す
    const values: Record<string, [number, number]> = {};
    const measure = async (command: string) => {
      await exec("scoreboard players set s r -99");
      await exec("scoreboard players set v r -99");
      await exec(`execute store success score s r store result score v r run ${command}`);
      return [await score("s"), await score("v")] as [number, number];
    };
    for (const command of ["list", "list uuids", "help", "help list", "version", "datapack list", "datapack list available", "datapack list enabled",
      "fetchprofile entity Probe", "test stop", "test clearall", "test runfailed", "test runthat", "test pos", "test locate *"]) values[command] = await measure(command);
    results.values = values;
    const seed = BigInt(/\[(-?\d+)\]/.exec(await exec("seed"))![1]!);
    const [success, value] = await measure("seed");
    results.seed = { success, resultIsLow32Bits: BigInt(value) === BigInt.asIntN(32, seed) };

    // 4. 関数からの reload：load の関数、続きの行、予約、スコア
    const settle = async (command: string) => { await exec(command); await new Promise(resolve => setTimeout(resolve, 3_000)); await java.waitGameTicks(30); };
    const before = await scores("load", "extraLoad", "marker", "later");
    await settle("function a:reload");
    results.reload = { before, loadSeenByNextLine: await score("loadInside"), after: await scores("load", "extraLoad", "marker", "later") };

    // 5. datapack disable・enable：パックの関数、ほかのパックの load
    await settle("function a:disable");
    const disabled = { sameFunction: await score("extraFunction"), ...await scores("load", "extraLoad") };
    await exec("function b:f");
    const gone = await score("extraFunction");
    const again = await measure('datapack disable "file/extra"');
    await settle('datapack enable "file/extra"');
    await exec("function b:f");
    results.datapack = { disabled, afterDisableCallingIt: gone, disableAgain: again, enabled: await scores("load", "extraLoad", "extraFunction") };
  } finally {
    await java.stop();
    rmSync(work, { recursive: true, force: true });
  }
  if (process.env.JE2BE_SERVER_ADMIN_RECORD) writeFileSync(file, `${JSON.stringify(results, null, 1)}\n`);
  expect(results).toEqual(JSON.parse(readFileSync(file, "utf8")));
}, 240_000);
