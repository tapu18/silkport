// bedrockRuntime: "actions" のプローブを、BDS に入れるのと同じ束ね方で作り、代役のセッションで動かす（#2081）。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { actionsInTick } from "../bedrock.ts";
import { buildProbe } from "../pack-probe.ts";
import type { RuntimeStep } from "../probe-contract.ts";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** What the session was asked to do, in order. The runtime's own tick comes before the probe's gap. */
async function calls(steps: RuntimeStep[]): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), "runtime-actions-"));
  try {
    mkdirSync(join(dir, "scripts", "probe"), { recursive: true });
    mkdirSync(join(dir, "node_modules", "@minecraft", "server"), { recursive: true });
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    writeFileSync(join(dir, "node_modules", "@minecraft", "server", "package.json"), '{"type":"module","main":"index.js"}');
    writeFileSync(join(dir, "node_modules", "@minecraft", "server", "index.js"), `
      export let gap;
      export const system = {
        runInterval(run) { gap = run; return 1; }, clearRun() { gap = undefined; },
        afterEvents: { scriptEventReceive: { subscribe() {} } },
      };
      export const world = {
        getDynamicProperty() {}, setDynamicProperty() {}, getDimension: () => ({ getBlock: () => ({}) }),
        scoreboard: { getObjective() {} },
      };`);
    writeFileSync(join(dir, "scripts", "main.js"), `
      export const calls = [];
      export const commitState = () => { calls.push("commit"); };
      export const session = {
        ticking: false, unsupportedLines: new Set(), state: { schedule: { tick: 0 }, storage: { get() {} } },
        beginTick() { this.ticking = true; calls.push("begin"); },
        endTick() { this.ticking = false; calls.push("end"); },
        syncScores() { calls.push("sync"); },
        execute(ir) { calls.push(ir.source.slice("function ".length)); return { status: "executed", projection: { ok: true }, core: { success: true } }; },
      };`);
    const file = join(dir, "scripts", "probe", "runtime-actions.js");
    writeFileSync(file, buildProbe("runtime-actions", {
      mark: "MARK ", scores: [], storage: [], steps, restartMark: "RESTART ", stepProperty: "p",
      waitPlayers: false, waitFirstStart: false, inTick: actionsInTick(),
    }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await import(/* @vite-ignore */ pathToFileURL(file).href);
    const server = await import(/* @vite-ignore */ pathToFileURL(join(dir, "node_modules", "@minecraft", "server", "index.js")).href) as { gap?: () => void };
    const main = await import(/* @vite-ignore */ pathToFileURL(join(dir, "scripts", "main.js")).href) as { calls: string[]; session: { state: { schedule: { tick: number } } } };
    for (let i = 0; server.gap && i < 10; i++) { main.session.state.schedule.tick++; server.gap(); }
    expect(server.gap).toBeUndefined();
    return main.calls;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

it("runs the actions of one gap in one tick without any environment variable", async () => {
  for (const name of ["JE2BE_ACTIONS_IN_TICK", "JE2BE_VERIFY_REUSE", "JE2BE_SKIP_LINES"]) vi.stubEnv(name, undefined);
  expect(await calls([{ run: "a" }, { run: "b" }, { ticks: 1 }, { run: "c" }])).toEqual(["begin", "a", "b", "end", "begin", "c", "end", "sync"]);
});

it("ends the tick before the state is saved for a restart", async () => {
  vi.stubEnv("JE2BE_ACTIONS_IN_TICK", undefined);
  expect(await calls([{ run: "a" }, { restart: true }])).toEqual(["begin", "a", "end", "sync", "commit"]);
});

it("runs them outside a tick with JE2BE_ACTIONS_IN_TICK=0", async () => {
  vi.stubEnv("JE2BE_ACTIONS_IN_TICK", "0");
  expect(await calls([{ run: "a" }, { run: "b" }])).toEqual(["a", "b", "sync"]);
});
