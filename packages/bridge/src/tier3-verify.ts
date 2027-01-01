// Tier3 の書き直しを Java の記録と BDS で検証し、結果を記録する（#978、docs/design/tier3-rewrites.md）。CLI は tools/verify-rewrite.ts。
//
// 1. 元の本文を Java で動かし、正解を記録する
// 2. 元の本文を変換し、BE の照合が差分で失敗することを確かめる。起動の失敗などの例外は再現に数えない
// 3. 書き直した本文を Java と BE で照合する。続けて3回通れば合格
//
// 本文は、元のワールドと書き直しのディレクトリから読む。シナリオには書かない。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  compileBedrockRewrite, fixedJavaVersion, javaGrammarSources, readTier3Item, readTier3Original, readTier3Rewrite, setupJavaGrammar, sourceJava, writeBlockCommands, writeTier3Item,
  type Tier3Original, type Tier3Rewrite,
} from "@je2be/converter";
import { paths, repoRoot } from "./paths.ts";
import { rewriteResources } from "./rewrite-resources.ts";
import { scenarioBlockMapper } from "./scenario/block-mapper.ts";
import { assessComparison, compareStates } from "./scenario/compare.ts";
import { scenarioFunctionPath } from "./scenario/datapack.ts";
import { scenarioJavaVersion } from "./scenario/java-version.ts";
import { validateScenario } from "./scenario/load.ts";
import { currentJavaBlocks } from "./scenario/normalize.ts";
import { runBedrock, type WorldRewriter } from "./scenario/run.ts";
import { runJava } from "./scenario/run-java.ts";
import type { NormalizedState, Scenario, ScenarioCommandBlock, ScenarioDatapack, Vec3 } from "./scenario/types.ts";

/** 合格に要る、続けて通る照合の回数 */
export const VERIFICATION_RUNS = 3;

/** 検証用のシナリオ。本文と版はワールドから取るので、`world` に ID と位置だけを書く */
export type VerificationScenario = Omit<Scenario, "actions" | "datapack"> & {
  actions?: Scenario["actions"];
  datapack?: Partial<ScenarioDatapack>;
  world?: {
    /** 対象のほかに要る、ワールドの関数 */
    functions?: string[];
    /** 対象のほかに要る、ワールドの定義（`data/<名前空間>/predicate/<パス>.json` など） */
    definitions?: string[];
    /** 対象のチェーンの置き場所と、一緒に置くチェーン。at を省くと元の位置に置く */
    chains?: { dimension?: string; head: Vec3; at?: Vec3 }[];
    /** 元と書き直しの両方の本文で置き換える座標。シナリオの読み込み範囲に移すため */
    positions?: { from: Vec3; to: Vec3 }[];
  };
};

export interface VerificationStage {
  name: "java-original" | "bedrock-original" | "java-rewrite" | "java-reference" | "bedrock-rewrite";
  /** 書き直しの照合の回（1〜） */
  run?: number;
  /** bedrock-original は matched だと不合格（問題を捉えていない） */
  status: "recorded" | "matched" | "different" | "error";
  seconds: number;
  /** 値がない側は null */
  differences?: { path: string; expected: unknown; actual: unknown }[];
  /** 一致しなかった必須の観測 */
  required?: { path: string; status: string }[];
  incomparable?: string[];
  error?: string;
  /** 一致しなかった段階で実行したコマンドと応答 */
  log?: string[];
}

export interface VerificationRecord {
  schemaVersion: 1;
  id: string;
  /** original は、元の仕掛けの記録と失敗の再現だけを行った結果 */
  result: "passed" | "failed" | "error" | "original";
  reason: string;
  verifiedAt: string;
  converter: string;
  java: { version: string; enabledPacks: string[] };
  bedrock: string;
  scenario: { name: string; sha256: string };
  /** 本文が呼ぶのに、シナリオに入れていないワールドの関数 */
  omittedFunctions: string[];
  /** 検証した書き直しのハッシュ。files などは rewrites.json の項目と同じ値 */
  hashes?: Record<string, unknown>;
  /** 元の仕掛けの Java の記録 */
  golden?: NormalizedState;
  stages: VerificationStage[];
}

export interface VerifyRewriteOptions {
  world: string;
  /** rewrites.json のあるディレクトリ */
  rewrites: string;
  id: string;
  /** 検証用のシナリオのファイル */
  scenario: string;
  /** 元の仕掛けの記録と失敗の再現だけを行う。書き直しの本文は要らず、rewrites.json も変えない */
  originalOnly?: boolean;
  log?: (line: string) => void;
}

const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
/** 記録に書いた形で比べる（undefined の項目を落とす） */
const saved = (state: NormalizedState): NormalizedState => JSON.parse(JSON.stringify(state)) as NormalizedState;

/** 検証に使ったコミット。追跡しているファイルに変更があれば -dirty を付ける */
function converterVersion(): string {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  return git("rev-parse", "HEAD") + (git("status", "--porcelain", "--untracked-files=no") ? "-dirty" : "");
}

/** 座標の置き換え。`1 2 3`、`x=1,y=2,z=3`、`x: 1, y: 2, z: 3` の並びだけを対象にする。連鎖しないよう1回で置き換える */
export function mapPositions(positions: readonly { from: Vec3; to: Vec3 }[]): (text: string) => string {
  if (!positions.length) return text => text;
  const targets = new Map(positions.map(({ from, to }) => [from.join(), to]));
  if (targets.size !== positions.length) throw new Error("positions の from が重なります");
  const number = (value: number) => String(value).replace("-", "\\-");
  const plain = positions.map(({ from }) => from.map(number).join("\\s+")).join("|");
  const keyed = positions.map(({ from }) => from.map((value, axis) => `${"xyz"[axis]}\\s*[=:]\\s*${number(value)}`).join("\\s*,\\s*")).join("|");
  const pattern = new RegExp(`(?<![\\w.~^+-])(?:${plain})(?![\\w.])|(?<![\\w.])(?:${keyed})(?![\\w.])`, "g");
  return text => text.replace(pattern, match => {
    // Drop the axis letters first, so only the three numbers are left to match.
    const to = targets.get([...match.matchAll(/-?\d+/g)].map(([value]) => value).join())!;
    let axis = 0;
    return match.replace(/-?\d+/g, () => String(to[axis++]));
  });
}

const DEFINITIONS = { recipe: "recipes", advancement: "advancements", predicate: "predicates", loot_table: "lootTables" } as const;

/** 元の本文を差し込んだシナリオと、書き直しを反映する関数を作る */
export function buildVerification(name: string, input: VerificationScenario, java: { version: string; enabledPacks: string[] }, original: Tier3Original) {
  const { world = {}, ...rest } = input;
  for (const key of ["java", "bedrock", "bedrockRewrite", "bedrockPending", "bedrockRuntime", "knownDiffs"] as const) {
    if (rest[key] !== undefined) throw new Error(`検証用のシナリオに ${key} は書けません`);
  }
  if (!rest.play?.length || !rest.requiredObservations?.length) throw new Error("検証用のシナリオには play と requiredObservations が必要です");
  const map = mapPositions(world.positions ?? []);
  const mapLines = (functions: Record<string, string[]>) => Object.fromEntries(Object.entries(functions).map(([id, lines]) => [id, lines.map(map)]));
  const at = (dimension: string, head: Vec3): Vec3 =>
    world.chains?.find(chain => (chain.dimension ?? "minecraft:overworld") === dimension && chain.head.join() === head.join())?.at ?? head;
  const place = (dimension: string, head: Vec3, pos: Vec3): Vec3 => {
    const origin = at(dimension, head);
    return [pos[0] - head[0] + origin[0], pos[1] - head[1] + origin[1], pos[2] - head[2] + origin[2]];
  };
  const chainKey = (dimension: string, head: Vec3) => `${dimension} ${head.join()}`;
  const chainBlocks = (commands: ReadonlyMap<string, readonly string[]>): ScenarioCommandBlock[] => original.chains.flatMap(({ dimension, head, blocks }) =>
    blocks.map((block, index) => {
      if (!block.kind || !block.facing) throw new Error(`コマンドブロックの種類か向きを読めません: ${dimension} ${block.pos.join(" ")}`);
      return {
        pos: place(dimension, head, block.pos), kind: block.kind, facing: block.facing, conditional: block.conditional, alwaysActive: block.auto,
        command: map(commands.get(chainKey(dimension, head))?.[index] ?? block.command),
      };
    }));
  const written = rest.datapack ?? {};
  const known = new Set([...Object.keys(original.functions), ...(original.target.kind === "composite" ? original.target.targets : [original.target])
    .flatMap(part => part.kind === "function" || part.kind === "bedrock" ? part.functions : [])]);
  for (const id of Object.keys(written.functions ?? {})) if (known.has(id)) throw new Error(`ワールドか書き直しから差し込む関数を、シナリオにも書いています: ${id}`);
  const build = (functions: Record<string, string[]>, commands: ReadonlyMap<string, readonly string[]>, removed: ReadonlySet<string>): Scenario & { id: string } => {
    const datapack: ScenarioDatapack = { ...written, functions: { ...written.functions, ...mapLines(functions) } };
    for (const [path, body] of Object.entries(original.definitions)) {
      if (removed.has(path)) continue;
      const [, namespace, kind, id] = /^data\/([^/]+)\/(recipe|advancement|predicate|loot_table)s?\/(.*)\.json$/.exec(path)!;
      const key = DEFINITIONS[kind as keyof typeof DEFINITIONS];
      datapack[key] = { ...datapack[key], [`${namespace}:${id}`]: JSON.parse(map(body)) as unknown };
    }
    const blocks = chainBlocks(commands);
    const scenario = {
      ...rest, id: name, datapack, actions: [...(blocks.length ? [{ commandBlocks: blocks }] : []), ...(rest.actions ?? [])],
      ...(java.version === fixedJavaVersion && !java.enabledPacks.length ? {} : { java }),
    };
    validateScenario(scenario);
    return scenario;
  };
  const scenario = build(original.functions, new Map(), new Set());
  return {
    scenario,
    /**
     * Java のコマンドだけの書き直しは、シナリオの本文を差し替えて両方で動かす。BE 側の実装があれば Java は元のまま動かし、
     * 変換するワールドだけを、取り込みと同じ形に書き直す。
     */
    rewritten(rewrite: Tier3Rewrite): { scenario: Scenario & { id: string }; rewriteWorld?: WorldRewriter } {
      const commands = new Map(rewrite.chains.map(({ dimension, head, commands }) => [chainKey(dimension, head), commands]));
      if (!rewrite.implementations.length) return { scenario: build({ ...original.functions, ...rewrite.functions }, commands, new Set(rewrite.removed)) };
      const implementations = rewrite.implementations.map(({ functions, source }) => ({ id: name, functions, code: compileBedrockRewrite(map(source), functions) }));
      return { scenario, rewriteWorld(directory, version) {
        const replaced = Object.fromEntries(rewrite.implementations.flatMap(({ functions }) => functions).filter(id => original.functions[id]).map(id => [id, [] as string[]]));
        for (const [id, lines] of Object.entries({ ...mapLines(rewrite.functions), ...replaced })) {
          const file = scenarioFunctionPath(directory, id, version?.functionDirectory);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, lines.map(line => line + "\n").join(""));
        }
        for (const path of rewrite.removed) rmSync(join(directory, "datapacks/je2be-scenario", path));
        const changes = original.chains.flatMap(({ dimension, head, blocks }) => {
          const next = commands.get(chainKey(dimension, head));
          return next ? blocks.map((block, index) => [place(dimension, head, block.pos), map(next[index]!)] as const) : [];
        });
        if (changes.length) writeBlockCommands(directory, "minecraft:overworld", changes);
        return implementations;
      } };
    },
  };
}

/** 必須の観測の不足と、説明できない差分を集める。空なら一致 */
function mismatch(expected: NormalizedState, actual: NormalizedState, required: string[]): Pick<VerificationStage, "differences" | "required" | "incomparable"> | undefined {
  const { passed, diffs, checks, incomparable } = assessComparison(expected, actual, required);
  return passed ? undefined : {
    differences: diffs.map(({ path, java, bedrock }) => ({ path, expected: java ?? null, actual: bedrock ?? null })),
    required: checks.filter(({ status }) => status !== "matched").map(({ path, status }) => ({ path, status })), incomparable,
  };
}

function javaMismatch(expected: NormalizedState, actual: NormalizedState): VerificationStage["differences"] {
  if (isDeepStrictEqual(expected, actual)) return undefined;
  const { diffs } = compareStates(expected, actual);
  // compareStates allows small shifts of effects and poses, but the same Java version must repeat them exactly.
  return diffs.length ? diffs.map(({ path, java, bedrock }) => ({ path, expected: java ?? null, actual: bedrock ?? null }))
    : (Object.keys({ ...expected, ...actual }) as (keyof NormalizedState)[]).filter(key => !isDeepStrictEqual(expected[key], actual[key]))
      .map(key => ({ path: key, expected: expected[key] ?? null, actual: actual[key] ?? null }));
}

/** 止める理由。段階の結果は記録に残っている */
class Stop extends Error {}

/**
 * 1件を検証する。準備（本文の読み出しと検査）の誤りは例外にし、記録を書かない。
 * それより後の結果は、合否を問わず `verification/<ID>.json` と rewrites.json の項目に書く。
 */
export async function verifyRewrite({ world, rewrites, id, scenario: scenarioFile, originalOnly = false, log = () => {} }: VerifyRewriteOptions): Promise<VerificationRecord> {
  if (!/^[\w-][\w.-]*$/.test(id)) throw new Error(`記録のファイル名に使えない ID です: ${id}`);
  const entry = readTier3Item(rewrites, id);
  if (!originalOnly && entry.status !== "adopted") throw new Error(`${id}: 検証する項目の status は adopted にします`);
  const { version, enabledPacks } = sourceJava(world);
  const release = javaGrammarSources().find(source => source.version === version);
  if (!version || !release) throw new Error("ワールドの Java の版は、検証できる版（tools/java-grammars.json と固定版）にありません");
  await setupJavaGrammar(release);
  const java = { version, enabledPacks };
  const opts = { java: paths.java, chunkerJar: "", rewrite: await rewriteResources() };
  const scenarioBytes = readFileSync(scenarioFile);
  const input = JSON.parse(scenarioBytes.toString("utf8")) as VerificationScenario;
  const name = basename(scenarioFile, ".json");
  const original = readTier3Original(world, entry, input.world ?? {}, opts);
  const verification = buildVerification(name, input, java, original);
  const rewrite = originalOnly ? undefined : readTier3Rewrite(world, rewrites, entry, opts);
  const rewritten = rewrite && verification.rewritten(rewrite);
  if (original.omittedFunctions.length) log(`注意: 本文が呼ぶ次の関数がシナリオにありません（world.functions に足す）: ${original.omittedFunctions.join("、")}`);

  const servers = JSON.parse(readFileSync(join(repoRoot, "tools/servers.json"), "utf8")) as { bedrock: { version: string } };
  const record: VerificationRecord = {
    schemaVersion: 1, id, result: "error", reason: "", verifiedAt: new Date().toISOString(), converter: converterVersion(), java, bedrock: servers.bedrock.version,
    scenario: { name, sha256: sha256(scenarioBytes) }, omittedFunctions: original.omittedFunctions,
    ...(rewrite && { hashes: { ...rewrite.generated, sha256: rewrite.sha256 } }), stages: [],
  };
  const required = input.requiredObservations!;
  const runtime = await scenarioJavaVersion(verification.scenario.java, !!input.players?.length);
  const mapper = await scenarioBlockMapper();
  const stage = async (
    label: string, stageName: VerificationStage["name"], run: number | undefined, execute: () => Promise<{ state: NormalizedState; log: string[] }>,
    judge: (state: NormalizedState) => Partial<VerificationStage> & { status: VerificationStage["status"] },
  ): Promise<VerificationStage> => {
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 100) / 10;
    const head = { name: stageName, ...(run !== undefined && { run }) };
    let result: VerificationStage;
    try {
      const { state, log: lines } = await execute();
      const judged = judge(saved(state));
      result = { ...head, seconds: seconds(), ...judged, ...(judged.status === "different" && { log: lines.filter(line => !line.startsWith("convert: ")) }) };
    } catch (error) {
      result = { ...head, status: "error", seconds: seconds(), error: message(error) };
    }
    record.stages.push(result);
    log(`${label}: ${{ recorded: "記録", matched: "一致", different: "差分あり", error: "実行できない" }[result.status]}（${result.seconds} 秒）`);
    if (result.status === "error") throw new Stop(`${label}を実行できませんでした: ${result.error}`);
    return result;
  };
  let failedBefore = false, runs = 0;
  let javaResult = "not-run", bedrockResult = "not-run";
  try {
    await stage("元の仕掛けの Java の記録", "java-original", undefined, () => runJava(verification.scenario, runtime), state => {
      record.golden = state;
      return { status: "recorded" };
    });
    const golden = record.golden!;
    const missing = assessComparison(golden, golden, required).checks.filter(({ status }) => status === "missing").map(({ path }) => path);
    if (missing.length) throw new Stop(`必須の観測が Java の記録にありません: ${missing.join("、")}`);
    const expected = verification.scenario.java ? currentJavaBlocks(golden) : golden;
    const compare = (state: NormalizedState) => {
      const found = mismatch(expected, state, required);
      return { status: found ? "different" as const : "matched" as const, ...found };
    };
    const before = await stage("元の仕掛けの BE の照合", "bedrock-original", undefined, () => runBedrock(verification.scenario, mapper), compare);
    record.result = "failed";
    if (before.status === "matched") throw new Stop("元の仕掛けが BE の照合に通りました。シナリオが問題を捉えていません");
    if (!before.differences?.length && !before.required?.some(({ status }) => status !== "incomparable")) throw new Stop("元の仕掛けの BE の観測が比較不能で、失敗を再現できていません");
    failedBefore = true;
    if (!rewritten) {
      record.result = "original";
      record.reason = "元の仕掛けの Java の記録を取り、BE の照合が差分で失敗することを確かめました";
    } else {
      const reference = !!rewritten.rewriteWorld;
      for (let run = 1; run <= VERIFICATION_RUNS; run++) {
        const inJava = await stage(`${run} 回目の Java の照合`, reference ? "java-reference" : "java-rewrite", run, () => runJava(rewritten.scenario, runtime), state => {
          const differences = javaMismatch(golden, state);
          return { status: differences ? "different" : "matched", ...(differences && { differences }) };
        }).catch(error => { record.result = "error"; throw error; });
        javaResult = inJava.status !== "matched" ? "failed" : reference ? "reference" : "passed";
        if (inJava.status !== "matched") throw new Stop(`${run} 回目の Java の照合で${reference ? "、元の仕掛けの記録が再現しませんでした" : "差分が出ました"}`);
        const inBedrock = await stage(`${run} 回目の BE の照合`, "bedrock-rewrite", run, () => runBedrock(rewritten.scenario, mapper, rewritten.rewriteWorld), compare)
          .catch(error => { record.result = "error"; throw error; });
        bedrockResult = inBedrock.status === "matched" ? "passed" : "failed";
        if (inBedrock.status !== "matched") throw new Stop(`${run} 回目の BE の照合で差分が出ました`);
        runs = run;
      }
      record.result = "passed";
      record.reason = `書き直しが ${VERIFICATION_RUNS} 回続けて照合に通りました`;
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    // A run that could not finish says nothing about the comparison, even if an earlier one passed.
    if (record.result === "error" && bedrockResult === "passed") bedrockResult = "not-run";
    record.reason = error.message;
  }
  const file = `verification/${id}${originalOnly ? ".original" : ""}.json`;
  mkdirSync(join(rewrites, "verification"), { recursive: true });
  writeFileSync(join(rewrites, file), JSON.stringify(record, null, 2) + "\n");
  if (rewrite) {
    writeTier3Item(rewrites, id, rewrite.generated, {
      scenario: name, failedBefore, java: javaResult, bedrock: bedrockResult, runs, converter: record.converter, sha256: rewrite.sha256,
      result: record.result, reason: record.reason, verifiedAt: record.verifiedAt, javaVersion: version, enabledPacks, bedrockVersion: record.bedrock, scenarioSha256: record.scenario.sha256, record: file,
    });
  }
  log(`${record.reason}\n記録: ${join(rewrites, file)}`);
  return record;
}
