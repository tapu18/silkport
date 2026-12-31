// vitest を通さずにサーバーを起動するツールが、実サーバーテストの実行中は待つこと（#1931）。サーバーは起動しない。
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { repoRoot } from "../packages/bridge/src/paths.ts";
import { acquireServerTestLock } from "../packages/bridge/src/server-test-lock.ts";

it.each([
  ["profile:tick", "tools/tick-profile.ts", (world: string) => ["--converted", world]],
  ["handoff:worlds", "tools/handoff-worlds.ts", (world: string) => ["--maps-only", "--map", `demo=${world}`, "--no-rewrites", "demo"]],
])("%s waits while server tests run", async (_, tool, args) => {
  const dir = mkdtempSync(join(tmpdir(), "je2be-tool-lock-"));
  const lock = join(dir, "server-tests.lock"), world = join(dir, "world"), out = join(dir, "out");
  mkdirSync(world);
  const release = await acquireServerTestLock(lock);
  // 子は、ロックを持つプロセスの子でも vitest の子でもない、別の worktree の実行に見せる
  const { VITEST: _v, JE2BE_SERVER_TEST_LOCK_HELD: _h, ...env } = process.env;
  const child = spawn(process.execPath, [join(repoRoot, tool), ...args(world), "--out", out],
    { cwd: repoRoot, env: { ...env, JE2BE_SERVER_TEST_LOCK: lock, TMPDIR: dir }, stdio: ["ignore", "ignore", "pipe"] });
  onTestFinished(async () => {
    if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await once(child, "exit"); }
    release();
    rmSync(dir, { recursive: true, force: true });
  });
  let messages = "";
  child.stderr.on("data", (chunk: Buffer) => { messages += chunk; });
  await expect.poll(() => messages, { timeout: 30_000 }).toContain(`別の実サーバーテストの終了を待っています（持ち主: pid ${process.pid}`);
  expect(child.exitCode).toBeNull();
  expect([existsSync(join(out, "report.json")), existsSync(join(out, "demo.mcworld"))]).toEqual([false, false]);
}, 60_000);
