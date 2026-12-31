// 警告の見た目の区分（effect）の判定（#1798・#1800、docs/proposals/report-impact.md の規則 1）。
import type { EffectOnly } from "../effect-only.ts";
import type { ReportWarning } from "./types.ts";

/** 警告を作る場所だけがわかること */
export interface EffectSource {
  /** 警告の対象が、粒子・音だけを出し、成否を使われない命令 */
  effectOnly?: EffectOnly | undefined;
  /** 失われるエンティティの項目 */
  field?: string;
  /** 置かれたアイテムの、失われるか確かめていない項目 */
  itemFields?: readonly string[];
}

/** 見た目の近似だけを知らせるコード */
const APPEARANCE_CODES: ReadonlySet<string> = new Set([
  "ENTITY_DISPLAY_APPEARANCE", "CMD_DISPLAY_MODEL", "CMD_ITEM_APPEARANCE", "DP_ITEM_APPEARANCE", "ITEM_APPEARANCE_LOST", "ENTITY_ITEM_APPEARANCE",
]);
const APPEARANCE_DETAIL = /^display: |^summon NBT (?:未対応|近似)キー: (?:Silent|Invisible)\b/;
/**
 * 置かれたアイテムの項目のうち、色・説明の表示・光沢・モデル・音だけを決めるもの。`項目（内訳）` の形は placed-items.ts が作る。
 * 効果・エンチャント・ブロックの条件や、ここにない項目は、働きが変わり得るとして区分を付けない。
 */
const ITEM_LOOKS: ReadonlySet<string> = new Set([
  "enchantment_glint_override", "tooltip_display", "hide_tooltip", "hide_additional_tooltip", "tooltip_style", "rarity", "item_model", "note_block_sound", "profile", "map_color",
  "potion_contents（custom_color）", "HideFlags", "CustomPotionColor", "SkullOwner", "display.MapColor",
]);
const ITEM_LORE = /^(?:lore|display\.Lore)（/;
const itemLooks = (field: string): boolean => { const name = field.replace(/^minecraft:/, ""); return ITEM_LOOKS.has(name) || ITEM_LORE.test(name); };
const APPEARANCE_FIELDS: ReadonlySet<string> = new Set(["Silent", "Invisible"]);

/** core の display-model.ts と display-pack.ts の文。モデルがなければ、表示エンティティは何も描画しない */
const MISSING_MODEL = /^(?:表示エンティティの見た目: )?(?:写し元に入り得る )?(.+?) の(?:リソースパックの)?モデルは生成対象外/;
/** 変換時にどのモデルを使うか決まらず、ほかで見つかったものだけを描画する */
const UNKNOWN_MODEL = /^モデルを集められない: |^マクロで決まるモデルは変換時に収集できない/;
export const UNKNOWN_MODEL_ID = "変換時に決まらないアイテム・ブロック";

export function warningEffect({ severity, code, detail = "" }: Pick<ReportWarning, "severity" | "code" | "detail">, { effectOnly, field, itemFields }: EffectSource): Pick<ReportWarning, "effect" | "subject"> {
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
  if (itemFields?.length && itemFields.every(itemLooks)) return { effect: "cosmetic" };
  return APPEARANCE_CODES.has(code) || APPEARANCE_DETAIL.test(detail) || field !== undefined && APPEARANCE_FIELDS.has(field) ? { effect: "cosmetic" } : {};
}
