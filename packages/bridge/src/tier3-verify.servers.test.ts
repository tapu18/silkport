// Tier3 の検証コマンド（tools/verify-rewrite.ts）の本体を、自作の Java 1.20.4 のワールドで動かす（#978）。
// 通る書き直しと通らない書き直しの記録を取り、記録の後に本文を変えると取り込みで不採用になることを確かめる。
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import type { ConvertReport, ReportWarning } from "@je2be/converter";
import { paths, repoRoot } from "./paths.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { scenarioJavaVersion } from "./scenario/java-version.ts";
import { javaAction } from "./scenario/run.ts";
import { verifyRewrite, type VerificationRecord, type VerificationScenario } from "./tier3-verify.ts";

const json = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
function write(file: string, body: string | object) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
}

it("records a rewrite that passes and one that fails, and adopts only the bodies it verified", async () => {
  const java = { version: "1.20.4", enabledPacks: ["bundle", "update_1_21"] };
  const work = mkdtempSync(join(paths.servers, "tier3-verify-"));
  const world = join(work, "world"), rewrites = join(work, "rewrites"), scenario = join(work, "scenarios/gate.json");
  const pack = "je2be-scenario", head = [40, -57, 40], dimension = "minecraft:overworld";
  const functions = {
    "t3:join": ["team add t3red", "team join t3red @e[type=armor_stand,tag=p1]", "team modify t3red friendlyFire false", "function t3:count", "setblock 44 -50 40 minecraft:tuff_bricks"],
    "t3:count": ["execute store result score #red t if entity @e[team=t3red]", "execute store result score #all t if entity @e[type=armor_stand]"],
  };
  const convert = (name: string, ...flags: string[]) => {
    const out = join(work, name);
    execFileSync(process.execPath, [join(repoRoot, "packages/converter/src/cli.ts"), "convert", world, "--out", out, ...flags], { stdio: "pipe", timeout: 180_000 });
    return json<ConvertReport & { warnings: ReportWarning[] }>(`${out}.report.json`);
  };
  try {
    const version = await scenarioJavaVersion(java);
    const server = await startScenarioJava({ functions }, version);
    try {
      await loadScenarioDatapack(server, { functions }, [], version);
      await server.exec("scoreboard objectives add t dummy");
      await javaAction(server, { commandBlocks: [
        { pos: [40, -57, 40], kind: "impulse", facing: "south", alwaysActive: false, command: "team list" },
        { pos: [40, -57, 41], kind: "chain", facing: "south", conditional: true, command: "function t3:join" },
      ] }, []);
      await server.dump({});
    } finally { await server.stop(); }
    cpSync(server.worldDirectory, world, { recursive: true });

    // シナリオには、差し込む本文の ID と位置だけを書く
    write(scenario, {
      description: "赤の受付",
      setup: ["scoreboard objectives add t dummy", ...[1, 2].map(n => `summon armor_stand ${n * 2 + 6}.5 -60 8.5 {Tags:["p${n}"],NoGravity:1b}`)],
      world: { chains: [{ head: [40, -57, 40], at: [2, -57, 2] }], positions: [{ from: [44, -50, 40], to: [8, -56, 4] }] },
      play: [{ run: "setblock 2 -57 1 minecraft:redstone_block" }, { ticks: 10 }],
      observe: { scores: ["t"], blocks: [{ from: [8, -56, 4] }] },
      requiredObservations: ["scores.t.#red", "scores.t.#all", "blocks.8,-56,4"],
    } satisfies VerificationScenario);
    const warnings = convert("baseline").warnings.filter(({ severity, where }) => severity === "action" && (where.startsWith(`${dimension} (`) || where.startsWith(`${pack} `))).map(({ code, where }) => ({ code, where }));
    expect(warnings.length).toBeGreaterThan(0);
    const chain = { kind: "chain", dimension, head }, commands = ["scoreboard players set #all t 0", "function t3:join"];
    const good = join(rewrites, `packs/${pack}/data/t3/functions/count.mcfunction`);
    const item = { status: "adopted", differences: [], warnings };
    write(join(rewrites, "rewrites.json"), { schemaVersion: 1, rewrites: [
      { ...item, id: "wrong", parts: [{ commands }], target: { kind: "composite", targets: [chain, { kind: "bedrock", pack, functions: ["t3:join", "t3:count"], script: "bedrock/wrong.ts" }] } },
      { ...item, id: "tags", parts: [{ commands }], target: { kind: "composite", targets: [chain, { kind: "function", pack, functions: ["t3:join", "t3:count"] }] } },
    ] });
    write(join(dirname(good), "join.mcfunction"), "# 所属をタグで持つ\ntag @e[type=armor_stand,tag=p1] add t3_red\nfunction t3:count\nsetblock 44 -50 40 minecraft:tuff_bricks\n");
    write(good, "execute store result score #red t if entity @e[tag=t3_red]\nexecute store result score #all t if entity @e[type=armor_stand]\n");
    write(join(rewrites, "bedrock/wrong.ts"), `import type { Rewrite } from "silkport";
export default { functions: {
  "t3:join"(call) {
    call.runFunction("t3:count");
    call.dimension.setBlockType({ x: 44, y: -50, z: 40 }, "minecraft:tuff_bricks");
  },
  "t3:count"(call) {
    call.scores.set("#red", "t", 0);
    call.scores.set("#all", "t", call.dimension.getEntities({ type: "minecraft:armor_stand" }).length);
  },
} } satisfies Rewrite;
`);

    const options = { world, rewrites, scenario, log: (line: string) => console.log(line) };
    const wrong = await verifyRewrite({ ...options, id: "wrong" });
    const golden = { scores: { t: { "#red": 1, "#all": 2 } }, blocks: { "8,-56,4": "minecraft:tuff_bricks" } };
    expect(wrong).toMatchObject({ result: "failed", java, omittedFunctions: [], golden });
    expect(wrong.stages.map(({ name, run, status }) => [name, run, status])).toEqual([
      ["java-original", undefined, "recorded"], ["bedrock-original", undefined, "different"], ["java-reference", 1, "matched"], ["bedrock-rewrite", 1, "different"],
    ]);
    // 間違えた値だけが差分になる。チェーン・座標の置き換え・もう一方のスコアは合っている
    expect(wrong.stages.at(-1)).toMatchObject({ differences: [{ path: "scores.t.#red", expected: 1, actual: 0 }], required: [{ path: "scores.t.#red", status: "different" }] });

    const tags = await verifyRewrite({ ...options, id: "tags" });
    expect(tags).toMatchObject({ result: "passed", java, golden });
    expect(tags.stages.slice(2).map(({ name, run, status }) => [name, run, status])).toEqual([1, 2, 3].flatMap(run => [["java-rewrite", run, "matched"], ["bedrock-rewrite", run, "matched"]]));
    expect(json<VerificationRecord>(join(rewrites, "verification/tags.json"))).toEqual(JSON.parse(JSON.stringify(tags)));
    const records = json<{ rewrites: { verification: unknown }[] }>(join(rewrites, "rewrites.json")).rewrites.map(({ verification }) => verification);
    const commit = expect.stringMatching(/^[0-9a-f]{40}(-dirty)?$/);
    expect(records).toMatchObject([
      { failedBefore: true, java: "reference", bedrock: "failed", runs: 0, result: "failed", converter: commit },
      { failedBefore: true, java: "passed", bedrock: "passed", runs: 3, result: "passed", converter: commit, javaVersion: "1.20.4", enabledPacks: java.enabledPacks, record: "verification/tags.json" },
    ]);

    expect(convert("verified", "--rewrites", rewrites).rewrites).toMatchObject([
      { id: "wrong", status: "unsupported", reason: expect.stringContaining("採用条件") }, { id: "tags", status: "adopted" },
    ]);
    writeFileSync(good, readFileSync(good, "utf8") + "# 検証の後に変えた\n");
    expect(convert("changed", "--rewrites", rewrites).rewrites).toMatchObject([
      { id: "wrong", status: "unsupported" }, { id: "tags", status: "unsupported", reason: expect.stringContaining("書き直しのハッシュが一致しません") },
    ]);
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 900_000);
