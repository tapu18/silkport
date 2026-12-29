import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { INIT_LOG_MARK, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { BedrockServer } from "./bedrock.ts";
import { repoRoot } from "./paths.ts";
import type { ClosureCounts } from "./probe-contract.ts";
import { buildConvertedWorld } from "./scenario/run.ts";

// 関数の行をクロージャに組み立てる経路（#1627）が、変換したワールドで既定で入り（#1718）、解釈に戻しても同じ結果になり、深い再帰で BDS のスタックをあふれさせないこと。

/** 1 段の JS の呼び出しが多い行。解釈に戻した行（facing）と return run も通る。 */
const steps = "as @e[tag=one] at @s positioned ~ ~ ~ if score #one deep matches 1 if entity @e[tag=one] as @e[tag=one] rotated as @s align xyz anchored eyes";
/** 関数の入れ子の深さ。上限は 128。1 周で 2 段深くなる。 */
const DEPTH = 120;
const recursion: Record<string, (next: string) => string> = {
  plain: next => next,
  steps: next => `execute ${steps} run ${next}`,
  interpreted: next => `execute as @e[tag=one] facing 0 0 0 run ${next}`,
  returning: next => `execute ${steps} run return run execute ${steps} run ${next}`,
  macro: next => `$execute ${steps} if score #one deep matches $(n) run ${next} {n:$(n)}`,
};
/** 引数付きで呼ぶ関数（#1856）。どの段も同じ引数なので、展開は 1 回だけになる。 */
const args = (name: string, value: string) => name === "macro" ? ` {n:${value}}` : "";
const names = Object.keys(recursion);

it("gives the scores of the interpreter, also at the depth limit, and is on unless switched off", async () => {
  const { java } = JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as { java: { version: string } };
  await setupJavaGrammar(javaGrammarSources().find(({ version }) => version === java.version)!);
  const converted = await buildConvertedWorld({
    id: "test/closures", description: "closures", setup: ["scoreboard objectives add deep dummy", "summon minecraft:armor_stand 4 -60 4 {NoGravity:1b,Tags:[\"one\"]}"], actions: [], observe: {},
    datapack: {
      functions: {
        "deep:tick": ["scoreboard players add #ticks deep 1", "scoreboard players set #one deep 1", ...names.map(name => `execute if score #ticks deep matches 20 run function deep:start_${name}`),
          "scoreboard players add #ran deep 1", "execute if score #ticks deep matches 100.. run function deep:forever"],
        ...Object.fromEntries(names.flatMap(name => [[`deep:start_${name}`, [`function deep:${name}${args(name, "1")}`, `scoreboard players set #after_${name} deep 1`]],
          [`deep:${name}`, [`scoreboard players add #${name} deep 1`, `${name === "macro" ? "$" : ""}execute if score #${name} deep matches ..${DEPTH / 2 - 1} run function deep:next_${name}${args(name, "$(n)")}`]], [`deep:next_${name}`, [recursion[name]!(`function deep:${name}`)]]])),
        "deep:forever": ["scoreboard players add #forever deep 1", `execute ${steps} run function deep:forever`],
      },
      functionTags: { "minecraft:tick": { values: ["deep:tick"] } },
    },
  }, []);
  const logged = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const run = async (closures: boolean) => {
      logged.mockClear();
      const bds = await BedrockServer.start({ world: converted.world, worldSettings: "preserve", closures });
      let stopped: string;
      try {
        await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
        await bds.waitTicks(40);
        for (const [name, value] of [...names.map(name => [name, DEPTH / 2]), ...names.map(name => [`after_${name}`, 1])] as const) {
          expect((await bds.exec(`scoreboard players test #${name} deep ${value} ${value}`)).result?.successCount, `${name} ${closures}`).toBe(1);
        }
        const line = await bds.waitForLog(line => line.includes("deep:forever"), 30_000, "depth limit");
        stopped = line.slice(line.indexOf("[Scripting]")).replace(/ \(tick ran .*/, "");
      } finally { await bds.stop(); }
      const counts = logged.mock.calls.map(([text]) => String(text)).find(text => text.startsWith("JE2BE_CLOSURE_COUNTS "));
      return { stopped, counts: counts && JSON.parse(counts.slice("JE2BE_CLOSURE_COUNTS ".length)) as ClosureCounts };
    };
    const interpreted = await run(false), closures = await run(true);
    expect(interpreted.counts).toMatchObject({ on: false, assembled: 0, entered: 0 });
    expect(interpreted.stopped).toContain("depth");
    expect(closures.stopped).toBe(interpreted.stopped);
    // The probe of `closures: true` only reads the counts, so this is what a converted world does by itself.
    const counts = closures.counts as ClosureCounts;
    expect(counts).toMatchObject({ on: true, assembled: 2 + 3 * names.length - 2, expansions: 2, macros: { made: 2, reused: DEPTH - 3 }, refused: {} });
    expect(counts.entered).toBeGreaterThan(40);
  } finally {
    logged.mockRestore();
    rmSync(converted.work, { recursive: true, force: true });
  }
});
