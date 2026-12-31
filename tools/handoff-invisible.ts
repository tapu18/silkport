// 所有者に渡す一式の、人に見えないもの（#1909、docs/output-validation.md）。変換レポートと、できた .mcworld の中身から数える。
import AdmZip from "adm-zip";
import type { ConvertReport } from "../packages/converter/src/convert.ts";
import type { ReportWarning } from "../packages/converter/src/convert-report.ts";

type SubjectKind = NonNullable<ReportWarning["subject"]>["kind"];

export interface InvisibleReport {
  warnings: readonly Pick<ReportWarning, "effect" | "subject" | "area" | "where" | "what">[];
  entities?: { fields: readonly Pick<ConvertReport["entities"]["fields"][number], "type" | "field" | "dimension" | "uuid" | "pos">[] };
  displayCommands?: readonly unknown[];
}
export interface InvisibleKind {
  kind: SubjectKind | "unknown";
  id: string;
  /** Commands, in functions, command blocks and chains. */
  lines: number;
  /** Entities saved in the world. */
  entities: number;
}
export interface InvisibleSummary {
  kinds: InvisibleKind[];
  /** The directories in `resource_packs/` of the .mcworld. */
  packs: string[];
  /** Set when item or block displays are used and no pack has a model for them. */
  displaysWithoutPack?: { entities: number; lines: number };
}

const DISPLAY_PACK = "je2be_display";
const names: Record<InvisibleKind["kind"], string> = { particle: "粒子", model: "表示エンティティのモデル", unknown: "不明" };

export const resourcePackNames = (archive: string | Buffer): string[] => new AdmZip(archive).getEntries()
  .flatMap(({ entryName }) => /^resource_packs\/([^/]+)\/manifest\.json$/.exec(entryName)?.[1] ?? []).sort();

export function summarizeInvisible(report: InvisibleReport, packs: readonly string[]): InvisibleSummary {
  const kinds = new Map<string, InvisibleKind>(), seen = new Set<string>();
  for (const { effect, subject, area, where, what } of report.warnings) {
    if (effect !== "invisible") continue;
    const kind = subject?.kind ?? "unknown", id = subject?.id ?? "—", key = JSON.stringify([kind, id]);
    const one = kinds.get(key) ?? { kind, id, lines: 0, entities: 0 };
    kinds.set(key, one);
    if (area !== "entity") { one.lines++; continue; }
    // One entity can have several warnings.
    const entity = JSON.stringify([key, where, what]);
    if (!seen.has(entity)) one.entities++;
    seen.add(entity);
  }
  // Each display that shows something has an entry, with or without a model. Text needs no pack.
  const displays = new Set((report.entities?.fields ?? [])
    .filter(({ type, field }) => field === "display" && (type === "minecraft:item_display" || type === "minecraft:block_display"))
    .map(({ type, dimension, uuid, pos }) => JSON.stringify([type, dimension, uuid, pos]))).size;
  const lines = report.displayCommands?.length ?? 0;
  return {
    kinds: [...kinds.values()].sort((a, b) => b.lines + b.entities - a.lines - a.entities || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    packs: [...packs],
    ...((displays || lines) && !packs.includes(DISPLAY_PACK) && { displaysWithoutPack: { entities: displays, lines } }),
  };
}

/** Next to the verdict, which it does not change. */
export const invisibleNote = (summary: InvisibleSummary | undefined): string =>
  summary?.kinds.length ? `（見えないもの ${summary.kinds.length} 種）` : "";

/** The section of `handoff.md`. */
export function invisibleMarkdown(worlds: readonly { file: string; invisible?: InvisibleSummary }[]): string[] {
  const all = worlds.flatMap(({ file, invisible }) => invisible ? [{ file, ...invisible }] : []);
  if (!all.length) return [];
  const cell = (text: string) => text.replaceAll("|", "\\|");
  const found = all.flatMap(({ file, kinds }) => kinds.map((one) => `| ${file} | ${names[one.kind]} | ${cell(one.id)} | ${one.lines} | ${one.entities} |`));
  return ["", "## 人に見えないもの", "",
    "変換レポートで「人に見えないもの」に区分した警告を、種類ごとに数えたもの。行はコマンド、個体はワールドに保存済みのエンティティ。変換時に決まらないものは、見えないことがある。手がかりや押す場所を示していないか、渡す前に確かめる。", "",
    ...found.length ? ["| ワールド | 種類 | ID | 行 | 個体 |", "| --- | --- | --- | ---: | ---: |", ...found] : ["なし。"],
    "", "### 入っているリソースパック", "",
    ...all.flatMap(({ file, packs, displaysWithoutPack: without }) => [`- ${file}: ${packs.map((name) => `\`${name}\``).join("、") || "なし"}`,
      ...without ? [`- **${file}: アイテム・ブロックの表示エンティティがあるのに、表示モデルのパック（\`${DISPLAY_PACK}\`）がない**（保存済みの個体 ${without.entities}、警告のあるコマンド ${without.lines} 行）。どれも描画されない`] : []])];
}
