import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { acquireServerTestLock } from "./server-test-lock.ts";

function lockPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "je2be-server-lock-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "nested", "server-tests.lock");
}

it("makes the next run wait, names the owner and hands the lock over on release", async () => {
  const path = lockPath();
  const release = await acquireServerTestLock(path);
  const messages: string[] = [];
  let acquired = false;
  const next = acquireServerTestLock(path, { pollMs: 5, log: (m) => messages.push(m) }).then((r) => { acquired = true; return r; });
  await expect.poll(() => messages).toEqual([expect.stringContaining(`pid ${process.pid}`)]);
  expect(acquired).toBe(false);
  release();
  (await next)();
});

it("recovers when another process holding the lock is killed", async () => {
  const path = lockPath();
  const module = fileURLToPath(new URL("./server-test-lock.ts", import.meta.url));
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    `const { acquireServerTestLock } = await import(${JSON.stringify(module)}); await acquireServerTestLock(${JSON.stringify(path)}); console.log("held"); setInterval(() => {}, 1000);`],
  { stdio: ["ignore", "pipe", "inherit"] });
  onTestFinished(() => { child.kill("SIGKILL"); });
  await once(child.stdout, "data");
  const messages: string[] = [];
  const next = acquireServerTestLock(path, { pollMs: 5, log: (m) => messages.push(m) });
  await expect.poll(() => messages).toEqual([expect.stringContaining(`pid ${child.pid}`)]);
  child.kill("SIGKILL");
  (await next)();
});

it("is taken once before the first server of a script outside vitest, and not by its children (#1931)", async () => {
  const path = lockPath();
  const release = await acquireServerTestLock(path);
  const module = JSON.stringify(fileURLToPath(new URL("./server-test-lock.ts", import.meta.url)));
  // The grandchild ends only if it does not wait for its parent.
  const script = `const { holdServerLock } = await import(${module});
    await Promise.all([holdServerLock(), holdServerLock()]); await holdServerLock();
    const { execFileSync } = await import("node:child_process");
    execFileSync(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(`await (await import(${module})).holdServerLock()`)}], { timeout: 20_000 });
    console.log("held"); setInterval(() => {}, 1000);`;
  const { VITEST: _v, JE2BE_SERVER_TEST_LOCK_HELD: _h, ...env } = process.env;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: { ...env, JE2BE_SERVER_TEST_LOCK: path }, stdio: ["ignore", "pipe", "pipe"] });
  onTestFinished(() => { child.kill("SIGKILL"); });
  let out = "", err = "";
  child.stdout.on("data", (chunk: Buffer) => { out += chunk; });
  child.stderr.on("data", (chunk: Buffer) => { err += chunk; });
  await expect.poll(() => err, { timeout: 20_000 }).toContain(`pid ${process.pid}`);
  expect(out).toBe("");
  release();
  await expect.poll(() => out, { timeout: 25_000 }).toBe("held\n");
  // Kept until the script ends.
  const messages: string[] = [];
  const next = acquireServerTestLock(path, { pollMs: 5, log: (m) => messages.push(m) });
  await expect.poll(() => messages).toEqual([expect.stringContaining(`pid ${child.pid}`)]);
  child.kill("SIGKILL");
  (await next)();
}, 60_000);

it.each(["java.ts", "bedrock.ts", "../../../tools/smoke-corpus.ts"])("is held by every place that starts a server: %s", (file) => {
  expect(readFileSync(new URL(file, import.meta.url), "utf8")).toContain("await holdServerLock();");
});

it("is enforced by the server test configuration", () => {
  // The config lies outside this package's TypeScript project, so read it instead of importing it.
  const config = readFileSync(new URL("../../../vitest.servers.config.ts", import.meta.url), "utf8");
  expect(config).toContain('globalSetup: ["packages/bridge/src/server-test-lock.ts"]');
});
