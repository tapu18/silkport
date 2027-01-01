// #389: サーバーの管理と開発のための命令が、BDS で Script の runCommand から使えるかを記録する。
// JE2BE_SERVER_ADMIN_RECORD=1 で results.bedrock.json を書き直す（台帳の上書きの根拠）。
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { withSimulatedPlayer } from "../../packages/bridge/src/simulated-player.ts";
import { guarded, open, privileged } from "./forms.ts";

const file = new URL("./results.bedrock.json", import.meta.url);

it("records which administration commands BE accepts from a script", async () => {
  const results: Record<string, Record<string, string>> = { syntax: {}, run: {} };
  await withSimulatedPlayer("Probe", async bds => {
    const run = async (command: string) => {
      const answer = await bds.exec(command);
      return answer.ok ? `successCount ${answer.result!.successCount}` : /syntax error/i.test(answer.error ?? "") ? "syntax error" : `error: ${answer.error}`;
    };
    // 構文だけ。実行されない条件の下なので、止める・追い出す命令も安全に確かめられる
    for (const form of ["say control", "no-such-command", ...privileged, ...open]) results.syntax![form] = await run(guarded(form));
    for (const command of ["list", "help", "help list", "op Probe", "deop Probe", "kick Probe", "list"]) results.run![`${Object.keys(results.run!).length + 1}: ${command}`] = await run(command);
  });
  if (process.env.JE2BE_SERVER_ADMIN_RECORD) writeFileSync(file, `${JSON.stringify(results, null, 1)}\n`);
  expect(results).toEqual(JSON.parse(readFileSync(file, "utf8")));
}, 180_000);
