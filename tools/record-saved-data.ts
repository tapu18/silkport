// 版ごとの Java が保存したワールドを記録し直す（#1786）。CI では流さない。読み取りの確認は packages/bridge/src/saved-data.test.ts。
// 使い方: node tools/record-saved-data.ts [版…]（省略すると全版。1 版 20 秒ほど）
import { javaGrammarSources } from "@je2be/converter";
import { recordWorld } from "../packages/bridge/src/saved-data/record.ts";
import { acquireServerTestLock } from "../packages/bridge/src/server-test-lock.ts";

process.env.JE2BE_ACCEPT_MOJANG_EULA = "1";
const versions = process.argv.slice(2), sources = javaGrammarSources();
for (const version of versions) if (!sources.some(source => source.version === version)) throw new Error(`unknown pinned Java version: ${version}`);
for (const source of sources.filter(({ version }) => !versions.length || versions.includes(version))) {
  // ほかの worker のテストが間に入れるよう、版ごとにロックを取る。
  const release = await acquireServerTestLock();
  const started = Date.now();
  try { await recordWorld(source); } finally { release(); }
  console.log(`${source.version}: ${((Date.now() - started) / 1000).toFixed(0)}s`);
}
