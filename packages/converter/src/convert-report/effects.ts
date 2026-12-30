// 警告の見た目の区分（effect）の判定（#1798、docs/proposals/report-impact.md の規則 1）。
import type { EffectOnly } from "../effect-only.ts";
import type { ReportWarning } from "./types.ts";

/** 警告を作る場所だけがわかること */
export interface EffectSource {
  /** 警告の対象が、粒子・音だけを出し、成否を使われない命令 */
  effectOnly?: EffectOnly | undefined;
  /** 失われるエンティティの項目 */
  field?: string;
}

/** 見た目の近似だけを知らせるコード */
const APPEARANCE_CODES: ReadonlySet<string> = new Set([
  "ENTITY_DISPLAY_APPEARANCE", "CMD_DISPLAY_MODEL", "CMD_ITEM_APPEARANCE", "DP_ITEM_APPEARANCE", "ITEM_APPEARANCE_LOST", "ENTITY_ITEM_APPEARANCE",
]);
const APPEARANCE_DETAIL = /^display: |^summon NBT (?:未対応|近似)キー: (?:Silent|Invisible)\b/;
const APPEARANCE_FIELDS: ReadonlySet<string> = new Set(["Silent", "Invisible"]);

/** core の display-model.ts と display-pack.ts の文。モデルがなければ、表示エンティティは何も描画しない */
const MISSING_MODEL = /^(?:表示エンティティの見た目: )?(?:写し元に入り得る )?(.+?) の(?:リソースパックの)?モデルは生成対象外/;
/** 変換時にどのモデルを使うか決まらず、ほかで見つかったものだけを描画する */
const UNKNOWN_MODEL = /^モデルを集められない: |^マクロで決まるモデルは変換時に収集できない/;
export const UNKNOWN_MODEL_ID = "変換時に決まらないアイテム・ブロック";

export function warningEffect({ severity, code, detail = "" }: Pick<ReportWarning, "severity" | "code" | "detail">, { effectOnly, field }: EffectSource): Pick<ReportWarning, "effect" | "subject"> {
  if (severity === "info") return {};
  if (effectOnly) {
    // 要対応の行は BE で失敗し、何も出ない。注意の行は近似して出る。
    return effectOnly.command === "particle" && severity === "action"
      ? { effect: "invisible", subject: { kind: "particle", id: effectOnly.id ?? "マクロで決まる粒子" } } : { effect: "cosmetic" };
  }
  if (code === "ENTITY_DISPLAY_APPEARANCE" || code === "CMD_DISPLAY_MODEL") {
    const id = MISSING_MODEL.exec(detail)?.[1] ?? (UNKNOWN_MODEL.test(detail) ? UNKNOWN_MODEL_ID : undefined);
    if (id !== undefined) return { effect: "invisible", subject: { kind: "model", id } };
  }
  return APPEARANCE_CODES.has(code) || APPEARANCE_DETAIL.test(detail) || field !== undefined && APPEARANCE_FIELDS.has(field) ? { effect: "cosmetic" } : {};
}
