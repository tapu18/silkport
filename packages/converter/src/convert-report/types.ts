// 変換レポートの型。
import type { References } from "../warning-references.ts";

/** action：変換できず省いた・動かない恐れ。caution：変換したが変わり得る。info：処理の記録 */
export type WarningSeverity = "action" | "caution" | "info";
export type WarningArea = "command_block" | "chain" | "datapack" | "entity" | "score" | "storage" | "sign" | "item" | "game_rule" | "world_setting" | "forceload" | "dimension" | "world_file" | "rewrite";

export interface ReportWarning {
  /** 安定した警告コード。分類できない理由は UNCLASSIFIED（試験で落とす） */
  code: string;
  severity: WarningSeverity;
  area: WarningArea;
  /** どこが（Java の次元・座標、パック名と path:行） */
  where: string;
  /** 何が（元のコマンド、エンティティの種類と属性） */
  what?: string;
  /** なぜ（日本語） */
  message: string;
  /** Java 側で直す内容。決まっていなければ「対処は未定」 */
  remedy: string;
  /** 元の reason・issue。日本語のときだけ Markdown に詳細として出す */
  detail?: string;
  /**
   * 状態を変えない差。cosmetic：見え方・聞こえ方だけが変わる。invisible：人に見えなくなる（変換時に決まらず、見えないことがあるものを含む）。
   * 重大度とは別で、進行に関わらないという意味ではない（#1798）。ないときは、状態が変わり得るか、判定していない。
   */
  effect?: "cosmetic" | "invisible";
  /** effect が invisible のとき、見えないものの種類。model：表示エンティティが見せるアイテム・ブロック */
  subject?: { kind: "particle" | "model"; id: string };
  /**
   * 警告の対象（保存済みのエンティティ、召喚する個体、目的変数、行が書く状態とブロック）を使うほかの行と、行が呼ぶ関数（#1800・#2108）。先に見る場所を示すもので、壊れているという意味ではない。
   * ないときは、見つからなかったか、数えていない。影響がないという意味ではない。
   */
  references?: References;
}

/** 値で文が変わる規則は、一覧（reportCodes）に載せる文を summary に書く。 */
export type Rule = { code: string; pattern: RegExp; remedy?: string }
  & ({ message: string } | { message: (match: RegExpExecArray) => string; summary: string });
/** 理由の文字列に頼らず、警告を作る場所で決まるコード */
export interface FixedRule { code: string; message: string; remedy?: string }

export interface ReportContext {
  dataVersion?: number;
  /** 変換器の版（git のコミットなど） */
  converterVersion: string;
  /** 地形変換器（Chunker）の版 */
  chunkerVersion: string;
  /** ID 対応と既定状態の資材の Java の版 */
  mappingJavaVersion: string;
  mappingDataVersion?: number;
}
