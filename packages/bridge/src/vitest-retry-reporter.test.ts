import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { formatTestError, type RetryEntry } from "./vitest-retry-reporter.ts";

const vitestBin = fileURLToPath(new URL("../../../node_modules/vitest/vitest.mjs", import.meta.url));
const reporterUrl = new URL("./vitest-retry-reporter.ts", import.meta.url).href;

describe("formatTestError", () => {
  test("メッセージと差分の先頭、発生箇所を残す", () => {
    const text = formatTestError({
      name: "AssertionError",
      message: "expected 1 to be 2",
      diff: "- Expected\n+ Received\n\n- 2\n+ 1",
      stacks: [{ file: "/w/packages/a/src/x.servers.test.ts", line: 3, column: 38 }],
    }, "/w");
    expect(text).toBe("AssertionError: expected 1 to be 2\n- Expected\n+ Received\n\n- 2\n+ 1\n    at packages/a/src/x.servers.test.ts:3:38");
  });

  test("長いメッセージは先頭の行だけにする", () => {
    const message = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const text = formatTestError({ name: "Error", message, stack: `Error: x\n    at run (/w/a.ts:1:2)` }, "/w");
    expect(text.split("\n")).toEqual([
      "Error: line 0", ...Array.from({ length: 7 }, (_, i) => `line ${i + 1}`), "…（ほか 12 行）", "    at run (/w/a.ts:1:2)",
    ]);
  });

  test("長いメッセージの後の差分は、変わった行と親の行だけを残す（#2184）", () => {
    const message = Array.from({ length: 200 }, (_, i) => `> command ${i}`).join("\n");
    const expected = ["{", '  "scores": {', '    "chk": {', ...Array.from({ length: 9 }, (_, i) => `      "#${i}": 0,`), "    },", '    "o4": {', '      "#a": 0,', "    },", "  },", "}"];
    const diff = [
      "\u001b[32m- Expected\u001b[39m", "\u001b[31m+ Received\u001b[39m", "",
      "\u001b[33m@@ -9,8 +9,8 @@\u001b[39m",
      ...expected.slice(8, 11).map((line) => `\u001b[2m  ${line}\u001b[22m`),
      '\u001b[32m-       "#8": 0,\u001b[39m', '\u001b[31m+       "#8": 5,\u001b[39m',
      "      },", '      "o4": {', '-       "#a": 0,', '+       "#a": 5,', "      },",
    ].join("\n");
    const lines = formatTestError({ name: "AssertionError", message, diff, expected: expected.join("\n") }).split("\n");
    expect(lines.slice(8)).toEqual([
      "…（ほか 192 行）", "- Expected", "+ Received",
      "  {", '    "scores": {', '      "chk": {', '-       "#8": 0,', '+       "#8": 5,',
      '      "o4": {', '-       "#a": 0,', '+       "#a": 5,',
    ]);
  });

  test("長すぎる差分は打ち切り、残りの行数を書く", () => {
    const diff = ["- Expected", "+ Received", "", ...Array.from({ length: 200 }, (_, i) => `+ ${i}`)].join("\n");
    const lines = formatTestError({ name: "Error", message: "x", diff }).split("\n");
    expect(lines).toHaveLength(82);
    expect(lines.at(-1)).toBe("…（ほか 123 行）");
  });
});

describe("retryReporter", () => {
  const dir = mkdtempSync(join(tmpdir(), "je2be-retry-reporter-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // 1回目だけ失敗して2回目に通るテストを実際の Vitest で流す
  test("再試行で通ったケースの初回のエラーを test-retries.jsonl とログに残す", () => {
    writeFileSync(join(dir, "flaky.test.ts"), [
      `import { expect, test } from "vitest";`,
      `let attempt = 0;`,
      `test("1回目だけ失敗する", () => {`,
      `  attempt++;`,
      `  expect(attempt, "初回の失敗").toBe(2);`,
      `});`,
      `test("初回から通る", () => {});`,
      `let compared = 0;`,
      `const state = (value) => ({ scores: { chk: Object.fromEntries(Array.from({ length: 30 }, (_, i) => ["#" + (i + 10), i === 20 ? value : 0])) } });`,
      `test("応答の後ろの差分", () => {`,
      `  expect(state(compared++ ? 0 : 5), Array(100).fill("> response").join("\\n")).toEqual(state(0));`,
      `});`,
    ].join("\n"));
    const report = join(dir, "test-retries.jsonl");
    writeFileSync(join(dir, "vitest.config.ts"), [
      `import { retryReporter } from ${JSON.stringify(reporterUrl)};`,
      `export default { test: { include: ["flaky.test.ts"], retry: 1, reporters: ["default", retryReporter({ reportPath: ${JSON.stringify(report)}, githubActions: true })] } };`,
    ].join("\n"));
    const result = spawnSync(process.execPath, [vitestBin, "run", "--config", pathToFileURL(join(dir, "vitest.config.ts")).pathname, "--root", dir], {
      cwd: dir, encoding: "utf8", env: { ...process.env, CI: "true" },
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);

    const entries = readFileSync(report, "utf8").trim().split("\n").map((line) => JSON.parse(line) as RetryEntry);
    expect(entries).toHaveLength(2);
    const entry = entries[0]!;
    expect(entry).toMatchObject({ file: "flaky.test.ts", test: "1回目だけ失敗する", retries: 1, result: "passed" });
    expect(entry.errors).toHaveLength(1);
    expect(entry.errors[0]).toMatch(/^AssertionError: 初回の失敗: expected 1 to be 2/);
    expect(entry.errors[0]).toContain("at flaky.test.ts:5:");

    // 変わった行から離れた親の行も、実際の Vitest の差分と expected から補う（#2184）
    expect(entries[1]!.errors[0]).toContain('- Expected\n+ Received\n  {\n    "scores": {\n      "chk": {\n-       "#30": 0,\n+       "#30": 5,\n    at ');

    expect(result.stderr).toContain("再試行で成功: flaky.test.ts > 1回目だけ失敗する (1回)\n失敗した試行のエラー 1:\nAssertionError: 初回の失敗: expected 1 to be 2");
    const annotation = result.stdout.split("\n").find((line) => line.startsWith("::warning "));
    expect(annotation).toMatch(/^::warning file=flaky\.test\.ts,title=Vitest retry passed::再試行で成功: .*%0A失敗した試行のエラー 1:%0AAssertionError: 初回の失敗/);
    expect(annotation).toContain("at flaky.test.ts:5:");
  }, 60_000);
});
