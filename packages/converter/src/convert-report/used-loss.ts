import { criterionLoss, type UsedLoss } from "@je2be/core";
import { recipeGroupNames, type RecipeGroup } from "../blocked-recipes.ts";
import type { CraftedRoutes } from "../recipes.ts";

/** `minecraft.used` と `minecraft.crafted` のアイテムを数えられない理由（#2054、#2181）。根拠は docs/findings/05-コマンドの意味の違い/2054-used-criteria.md */
export const USED_LOSS: Record<UsedLoss, string> = {
  shared: "BE では、ほかの Java のアイテムと同じアイテムになり、どちらのアイテムか区別できない",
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
/** 長い一覧は数だけにする */
const SHOWN = 5;
/** 数えられない作り方（#2181） */
export function craftedDetail({ missed, unread }: CraftedRoutes): string {
  return [...Object.entries(missed).map(([group, recipes]) => `${group === "cooking" ? "かまどなど" : recipeGroupNames[group as RecipeGroup]}（${recipes.slice(0, SHOWN).join("、")}${recipes.length > SHOWN ? ` ほか ${recipes.length - SHOWN} 件` : ""}）`),
    "村人との取引", ...(unread ? ["バニラのレシピ（server.jar がなく、読めない）"] : [])].join("、") + "では増えない";
}
