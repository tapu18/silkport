import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const workflow = readFileSync(new URL(".github/workflows/version-canary.yml", root), "utf8");
const block = /^  pull_request:\n    paths:\n((?:      .*\n)+)/m.exec(workflow)?.[1] ?? "";
const patterns = [...block.matchAll(/^      - "(.+)"$/gm)].map((match) => match[1]!);

/** GitHub Actions の paths と同じく、最後に一致した行で決まる。ここで使う `*`（`/` 以外）だけを扱う */
function runs(path: string): boolean {
  return patterns.reduce((included, line) => {
    const pattern = line.replace(/^!/, "");
    if (/[?+[\]{}]|\*\*/.test(pattern)) throw new Error(`unsupported pattern: ${line}`);
    const regexp = new RegExp(`^${pattern.replaceAll(".", "\\.").replaceAll("*", "[^/]*")}$`);
    return regexp.test(path) ? !line.startsWith("!") : included;
  }, false);
}

describe("paths of Version canary in a PR (#1720)", () => {
  it("does not run for its unit tests, which CI runs in npm run check", () => {
    const tests = readdirSync(new URL("tools/", root)).filter((name) => /^version-.*\.test\.ts$/.test(name));
    expect(tests).toContain("version-canary-select.test.ts");
    expect(tests.filter((name) => runs(`tools/${name}`))).toEqual([]);
  });

  it("still runs for the workflows and the code they use", () => {
    const sources = [".github/workflows/version-canary.yml", ".github/workflows/version-canary-axis.yml", "tools/version-canary.ts",
      "tools/version-canary-select.ts", "tools/version-canary-fetch.ts", "tools/version-canary-report.ts", "tools/version-series.ts",
      "packages/converter/src/download.ts", "packages/converter/src/geyser-source.ts"];
    expect(sources.filter((path) => !existsSync(new URL(path, root)) || !runs(path))).toEqual([]);
  });
});

describe("command-fuzz of Version canary (#1756)", () => {
  const job = (name: string) => new RegExp(`^  ${name}:\\n((?:(?:    .*)?\\n)+)`, "m").exec(workflow)?.[1] ?? "";
  const condition = (name: string) => /^    if: (.+)$/m.exec(job(name))?.[1];

  it("is skipped only in a PR, because its seed changes with every run", () => {
    expect(condition("command-fuzz")).toBe("${{ github.event_name != 'pull_request' }}");
  });

  it("does not stop the other jobs when it is skipped", () => {
    expect(job("detect")).not.toMatch(/^    needs:/m);
    expect(job("axis")).toMatch(/^    needs: detect$/m);
    // always() がないと、needs のジョブが飛ばされたときに report も飛ばされる
    expect(job("report")).toMatch(/^    needs: \[detect, axis, command-fuzz\]$/m);
    expect(condition("report")).toBe("${{ always() && !inputs.only_fuzz }}");
    expect(job("report")).toContain("github.event_name == 'schedule' && needs.command-fuzz.result != 'success'");
  });
});
