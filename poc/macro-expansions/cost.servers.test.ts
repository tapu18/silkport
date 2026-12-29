import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer } from "@je2be/bridge";
import { SCRIPT_API_VERSION } from "@je2be/converter";
import { CommandParser, compileMacroTemplate, serializeCommandIR, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { paths } from "../../packages/bridge/src/paths.ts";
import type { Request } from "./probe.ts";

// マクロの展開の使い回し（#1856）の費用。JE2BE_MACROS_OUTPUT があれば記録モード。なければ、短い時間で結果と回数だけを確かめる。
const output = process.env.JE2BE_MACROS_OUTPUT, MARK = "MACROS ";
/** 自作の関数。`short` は 2 行、`long` は座標・スコア・storage を使う 8 行。 */
const functions: Record<string, readonly string[]> = {
  "bench:short": ["$scoreboard players set #x bench $(x)", "scoreboard players add #value bench 1"],
  "bench:long": [
    "$scoreboard players set #x bench $(x)",
    "$execute if score #x bench matches $(x) run scoreboard players add #value bench 1",
    "$execute positioned $(x) $(y) $(z) unless entity @e[tag=none] run scoreboard players add #value bench 1",
    "$data modify storage bench:state key set value $(x)",
    "$execute if data storage bench:state {key:$(x)} run data modify storage bench:state hit set value $(y)",
    "$execute as @e[tag=one] at @s positioned ~$(y) ~ ~ if entity @s[tag=one] run scoreboard players add #value bench 1",
    "execute if score #x bench matches 0.. run scoreboard players add #value bench 1",
    "scoreboard players add #value bench 1",
  ],
};
/** 1 回の呼び出しで `#value` に足される数。 */
const added: Record<string, number> = { "bench:short": 1, "bench:long": 5 };

function encoded(): Record<string, string[]> {
  const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, { textFormat: "snbt" });
  return Object.fromEntries(Object.entries(functions).map(([id, lines]) => [id, lines.map(source => {
    if (source.startsWith("$")) {
      const compiled = compileMacroTemplate(parser, source, "26.3");
      if (!compiled.ok) throw Error(`${source}: ${compiled.reason}`);
      return serializeCommandIR({ grammarVersion: "26.3", textFormat: "snbt", ir: compiled.ir });
    }
    const parsed = parser.parse(source);
    if (!parsed.ok) throw Error(parsed.error.message);
    return serializeCommandIR({ grammarVersion: "26.3", textFormat: "snbt", ir: toCommandIR(source, parsed.nodes) });
  })]));
}

it("measures expanding, reusing and assembling macro functions in BDS", async () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-macros-pack-"));
  let bds: BedrockServer | undefined;
  try {
    const bundled = await build({ entryPoints: [fileURLToPath(new URL("probe.ts", import.meta.url))], bundle: true, format: "esm", platform: "neutral", target: "es2022", write: false, external: ["@minecraft/server", "./fixture.js"] });
    mkdirSync(join(root, "scripts"));
    writeFileSync(join(root, "scripts/main.js"), bundled.outputFiles[0]!.text);
    writeFileSync(join(root, "scripts/fixture.js"), `export const functions = ${JSON.stringify(encoded())};\n`);
    writeFileSync(join(root, "manifest.json"), JSON.stringify({ format_version: 2, header: { name: "Macro expansions probe", description: "#1856", uuid: "5a1f1856-7a0c-4c0e-9b1e-0d36d3f21a21", version: [1, 0, 0], min_engine_version: [1, 21, 0] },
      modules: [{ type: "script", language: "javascript", uuid: "5a1f1856-7a0c-4c0e-9b1e-0d36d3f21a22", version: [1, 0, 0], entry: "scripts/main.js" }],
      dependencies: [{ module_name: "@minecraft/server", version: SCRIPT_API_VERSION }] }));
    const server = bds = await BedrockServer.start({ behaviorPacks: [root] });
    type Result = { us: number; calls: number; score: number; counts: { reused: number; made: number }; lines: number; expansions: number; error?: string };
    let next = 1;
    const ask = async (request: Omit<Request, "id" | "ms">): Promise<Result> => {
      const id = next++;
      server.console(`scriptevent je2be:macros ${JSON.stringify({ id, ms: output ? 250 : 10, ...request })}`);
      const line = await server.waitForLog(text => text.includes(`${MARK}{"id":${id},`), 60_000, JSON.stringify(request));
      const result = JSON.parse(line.slice(line.indexOf(MARK) + MARK.length)) as Result;
      if (result.error) throw Error(result.error);
      return result;
    };
    const results: (Omit<Request, "id" | "ms"> & Result)[] = [];
    // 使い回さない、使い回して解釈、1〜4 回目で組み立てる。最後が製品の形。
    const ways = [[0, null, 0], [2048, null, 0], [2048, null, 1], [2048, null, 2], [2048, null, 3], [2048, null, 4], [2048, 32, 1]] as const;
    for (const name of Object.keys(functions)) for (const [index, repeat] of (output ? [1, 2, 3, 4, 6, 8, 16, 64] : [1, 4]).entries()) for (let turn = 0; turn < ways.length; turn++) {
      const [limit, doubt, assembleAt] = ways[(turn + index) % ways.length]!, request = { name, repeat, limit, doubt, assembleAt };
      const result = await ask(request);
      results.push({ ...request, ...result });
      // 温めるための 2 つの値と、計時に使わなかった回の分だけ、スコアは多い。
      expect(result.score % added[name]!).toBe(0);
      expect(result.score).toBeGreaterThanOrEqual(added[name]! * (result.calls + 2 * repeat));
      expect(result.counts.reused > 0).toBe(limit > 0 && repeat > 1);
      expect(result.expansions > 0).toBe(limit > 0 && assembleAt > 0 && assembleAt <= repeat);
      expect(result.lines).toBeLessThanOrEqual(2 * limit);
    }
    expect(server.log.filter(line => /\bERROR\].*\[Scripting\]|watchdog/i.test(line))).toEqual([]);
    if (output) writeFileSync(output, JSON.stringify({ date: new Date().toISOString(), load: loadavg(), results }));
  } finally {
    await bds?.stop();
    rmSync(root, { recursive: true, force: true });
  }
}, 600_000);
