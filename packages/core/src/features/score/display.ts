import type { NbtTag } from "../../nbt/nbt.ts";
import type { ParsedNode } from "../../command/parser.ts";
import { styledText } from "../item/name.ts";

/** Static text as a BE objective label: colors and styles become format codes, and `notes` tell what BE cannot show (#787). */
export function scoreDisplay(nodes: ParsedNode[], name: string): {text: string; notes: string[]} | undefined {
  const value = nodes.find(node => node.name === name && node.kind === "argument")?.value;
  return value?.kind === "text" ? staticScoreDisplay(value.value) : undefined;
}
export const scoreDisplayText = (nodes: ParsedNode[], name: string): string | undefined => scoreDisplay(nodes, name)?.text;

export const staticScoreDisplay = (value: NbtTag): {text: string; notes: string[]} | undefined => styledText(value, false);

export const scoreDisplayLoss = "BE keeps numeric scores and holder identities; per-score display names, dynamic display names and team-colored sidebars cannot be projected by the scoreboard API (#386).";

/** Settings that change only how Java draws the scores. BE always shows plain numbers, so a line runs with Java's result and this warning (#810, #2267). */
export const numberFormatLoss = "scoreboard: BE に数値の書式（numberformat）がないため、書式を付けずに数値をそのまま表示する";
export const renderTypeLoss = "scoreboard: BE にスコアの描画方法（rendertype）の設定がないため、ハートにせず数値をそのまま表示する";
export const autoUpdateLoss = "scoreboard: BE に表示の自動更新（displayautoupdate）の設定がないため、設定しても表示は変わらない";
export const scoreSettingLosses: readonly string[] = [numberFormatLoss, renderTypeLoss, autoUpdateLoss];

/** What BE does not show of a line that only sets how scores are drawn; undefined for other lines. */
export function scoreSettingLoss(nodes: readonly ParsedNode[]): string | undefined {
  const [group, op] = [nodes[0]?.name, nodes[1]?.name];
  const setting = group === "objectives" && op === "modify" ? nodes[3] : group === "players" && op === "display" ? nodes[2] : undefined;
  if (setting?.kind !== "literal") return;
  if (setting.name === "numberformat") return numberFormatLoss;
  if (setting.name === "rendertype") return renderTypeLoss;
  if (setting.name === "displayautoupdate") return autoUpdateLoss;
  return;
}

/** A score holder written as a UUID: Java gives the score to the entity with that UUID, Bedrock to a plain name (scenarios/scores/uuid-holder). */
export const uuidHolderLoss = "UUID で書いたスコアの保持者は、BE では同じ UUID のエンティティを指さず、その文字列の名前の保持者になる";
