// #977: 本物の文法と対応表で、CLI の `context` が1件の文脈を最後まで出すことを確かめる。サーバーは起動しない。
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { nbt, writeNbt } from "@je2be/core";
import { fixedJavaDataVersion, javaGrammarSources, setupJavaGrammar, type RewriteContextReport } from "@je2be/converter";

const cli = fileURLToPath(new URL("../../converter/src/cli.ts", import.meta.url));
let world: string;
const readers = 300;

beforeAll(async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.dataVersion === fixedJavaDataVersion)!);
  world = mkdtempSync(join(tmpdir(), "je2be-context-cli-"));
  const strings = (values: string[]) => nbt.list("string", values.map(nbt.string));
  const write = (path: string, body: string | Buffer) => { mkdirSync(dirname(join(world, path)), { recursive: true }); writeFileSync(join(world, path), body); };
  write("level.dat", gzipSync(writeNbt({ name: "", tag: nbt.compound({ Data: nbt.compound({ DataVersion: nbt.int(fixedJavaDataVersion),
    DataPacks: nbt.compound({ Enabled: strings(["vanilla", "file/gate"]), Disabled: strings([]) }) }) }) }, "java")));
  write("datapacks/gate/pack.mcmeta", JSON.stringify({ pack: { description: "", min_format: 101, max_format: 200 } }));
  write("datapacks/gate/data/t3/function/join.mcfunction", 'team join red @e[tag=p1]\ntellraw @a [{selector:"@e[team=blue]"},{score:{name:"#n",objective:"shown"}}]\ntrigger ready\n');
  write("datapacks/gate/data/t3/function/read.mcfunction", "execute if entity @e[team=red] run say open\n".repeat(readers));
  write("datapacks/gate/data/t3/function/macro.mcfunction", "$team join $(name) @s\n$tag @s add p$(n)\n$tag @s add q$(n)\n");
});
afterAll(() => rmSync(world, { recursive: true, force: true }));

it("パイプに渡しても、team join と同じチームを読む行を欠かさず出す", () => {
  const output = execFileSync("node", [cli, "context", world, "--function", "t3:join"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  expect(output.length).toBeGreaterThan(64 * 1024);
  const { states, uncounted } = JSON.parse(output) as RewriteContextReport;
  expect(states.map(({ state }) => state)).toEqual(["score ready", "score shown", "tag p1", "team *", "team blue", "team red"]);
  expect(states.find(({ state }) => state === "team red")!.others.filter(({ access }) => access === "read")).toHaveLength(readers);
  expect(uncounted.flatMap(({ sites }) => sites).map(site => "line" in site ? site.line : undefined)).toEqual([1, 2]);
});

it("指定の誤りは理由を出して失敗する", () => {
  const run = (...args: string[]) => spawnSync("node", [cli, "context", world, ...args], { encoding: "utf8" });
  expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("--function <ID> か --chain") });
  expect(run("--chain", "overworld", "1", "x", "2")).toMatchObject({ status: 1, stderr: expect.stringContaining("先頭の座標") });
  expect(run("--function", "t3:none")).toMatchObject({ status: 1, stderr: expect.stringContaining("関数がありません: t3:none") });
});
