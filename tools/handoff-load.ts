// 観測の間に、ほかの作業がマシンを使っていたかを handoff.md に出す（#1931）。
import { LOW_MEMORY_MB, memoryCell, memoryShort } from "./low-memory.ts";
import { otherCores, OVERLAP_CORES, type OtherCpu } from "./other-cpu.ts";
import type { Observation } from "./smoke-corpus.ts";

type Load = Pick<Observation, "otherCpu" | "actionsCpu" | "memory">;
interface World { file: string; bedrock: Load; bedrockPlayer: Load; bedrockActions?: Load }
export type Disturbance = "重なり" | "メモリ不足";

const overlaps = (cpu: OtherCpu | undefined) => !!cpu && otherCores(cpu) > OVERLAP_CORES;

/** 時間と停止の有無を、ワールドのせいと言い切れない理由。 */
export const disturbances = (run: Load): Disturbance[] =>
  [...overlaps(run.otherCpu) || overlaps(run.actionsCpu) ? ["重なり" as const] : [], ...memoryShort(run.memory) ? ["メモリ不足" as const] : []];

const runsOf = (worlds: readonly World[]) => worlds.flatMap(({ file, bedrock, bedrockPlayer, bedrockActions }) =>
  ([["なし", bedrock], ["あり", bedrockPlayer], ["操作", bedrockActions]] as const).flatMap(([label, run]) => run ? [{ file, label, run }] : []));

/** 印の付いた回があるときだけ、一覧の下に出す注意。判定は変えない。 */
export function loadNote(worlds: readonly World[]): string[] {
  const marked = runsOf(worlds).filter(({ run }) => disturbances(run).length);
  if (!marked.length) return [];
  return ["", `**ほかの作業と重なったか、メモリが足りなかった回：${marked.map(({ file, label, run }) => `${file}（${label}、${disturbances(run).join("・")}）`).join("、")}。`
    + "この回の `runTick`・時間予算の超過・停止は、ワールドの性質とは限らない。空いてから作り直す。**"];
}

export function loadMarkdown(worlds: readonly World[]): string[] {
  const cores = (cpu: OtherCpu | undefined) => cpu ? otherCores(cpu).toFixed(2) : "—";
  return ["", "## 観測中のほかの作業", "",
    `CPU は、BDS と観測の Node プロセスを除く全プロセスが使った平均のコア数。${OVERLAP_CORES} を超えたら「重なり」。メモリは、BDS の起動から観測の終わりまでの、マシン全体の空きとスワップの空きの最小値。空きが ${LOW_MEMORY_MB} MiB を下回るか、OOM killer が動いたら「メモリ不足」。`, "",
    "| ワールド | プレイヤー | CPU（観測した tick） | CPU（操作の間） | 空きメモリ / スワップの最小（MiB） | 印 |", "| --- | --- | ---: | ---: | --- | --- |",
    ...runsOf(worlds).map(({ file, label, run }) => `| ${file} | ${label} | ${cores(run.otherCpu)} | ${cores(run.actionsCpu)} | ${memoryCell(run.memory)} | ${disturbances(run).map((one) => `**${one}**`).join("・") || (run.otherCpu && run.memory ? "なし" : "—")} |`)];
}
