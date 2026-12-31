// Tier3 の書き直し1件を、Java の記録と BDS で検証して結果を記録する（#978、.claude/skills/tier3-rewrite/SKILL.md）。
//   npm run verify:rewrite -- <書き直しのディレクトリ> --id <ID> --world <Java ワールド> --scenario <シナリオ.json> [--original]
// --original は、書き直す前に、元の仕掛けの Java の記録と BE での失敗の再現だけを行う。
// 終了状態は、合格（--original では再現の成功）が 0、不合格・実行の失敗が 1、引数の誤りが 2。
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { acquireServerTestLock } from "../packages/bridge/src/server-test-lock.ts";
import { verifyRewrite } from "../packages/bridge/src/tier3-verify.ts";

const usage = "usage: npm run verify:rewrite -- <書き直しのディレクトリ> --id <ID> --world <Java ワールド> --scenario <シナリオ.json> [--original]";
function args() {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
      id: { type: "string" }, world: { type: "string" }, scenario: { type: "string" }, original: { type: "boolean", default: false },
    } });
    const [rewrites] = positionals;
    if (positionals.length !== 1 || !rewrites || !values.id || !values.world || !values.scenario) throw new Error("引数が足りないか、多すぎます");
    return { rewrites: resolve(rewrites), id: values.id, world: resolve(values.world), scenario: resolve(values.scenario), originalOnly: values.original };
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${usage}`);
    process.exit(2);
  }
}

const options = args();
const release = await acquireServerTestLock();
try {
  const { result } = await verifyRewrite({ ...options, log: line => console.log(line) });
  process.exitCode = result === "passed" || result === "original" ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally { release(); }
