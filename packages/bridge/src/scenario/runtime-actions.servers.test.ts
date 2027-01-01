// bedrockRuntime: "actions" の操作が、環境変数なしで、製品と同じく tick の中で動くことを BDS で確かめる（#2081）。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { repoRoot } from "../paths.ts";
import { runBedrockRuntimeActions } from "./load-tick.ts";

afterEach(() => { vi.unstubAllEnvs(); });

const { version } = (JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as { java: { version: string } }).java;

it("runs the actions inside a tick of the product's session by default", async () => {
  for (const name of ["JE2BE_ACTIONS_IN_TICK", "JE2BE_VERIFY_REUSE", "JE2BE_SKIP_LINES"]) vi.stubEnv(name, undefined);
  const { state, log } = await runBedrockRuntimeActions({
    description: "Actions of one gap, and one after a wait",
    setup: ["scoreboard objectives add n dummy"],
    datapack: { functions: { "t:add": ["scoreboard players add #n n 1"] } },
    actions: [{ run: "function t:add" }, { run: "function t:add" }, { ticks: 1 }, { run: "function t:add" }],
    observe: { scores: ["n"] },
  }, version);
  expect(state.scores).toEqual({ n: { "#n": 3 } });
  const places = log.flatMap((line) => /\[je2be-scenario\] .* ms (in tick|outside tick)/.exec(line)?.[1] ?? []);
  expect(places).toEqual(["in tick", "in tick", "in tick"]);
});
