import { criterionLoss, type UsedLoss } from "@je2be/core";

/** `minecraft.used` のアイテムを数えられない理由（#2054）。根拠は docs/findings/05-コマンドの意味の違い/2054-used-criteria.md */
export const USED_LOSS: Record<UsedLoss, string> = {
  shared: "BE では、ほかの Java のアイテムと同じアイテムになり、どちらを使ったか区別できない",
  renamed: "今の Java にない古いアイテムの名前",
  crossbow: "BE の通知では、クロスボウの装填と発射を区別できない",
  shield: "盾で防いだことを知らせる通知が BE にない",
  spear: "槍で攻撃したときに Java が数える条件を確かめていない",
  crop: "Java はブロックに向けて食べ始めたときと食べ終えたときに数えるが、BE は食べ始めにブロックへ向いていたかを知らせない",
  bed: "BE で置いたことを知らせる通知を確かめられていない",
};
/** 判定基準の名前。数えられない理由がわかるときは添える */
export function criterionLabel(criterion: string): string {
  const loss = criterionLoss(criterion);
  return `判定基準 ${criterion}${loss ? `（${USED_LOSS[loss]}）` : ""}`;
}
