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

export const scoreDisplayLoss = "BE keeps numeric scores and holder identities; per-score display names, hearts, number formats and team-colored sidebars cannot be projected by the scoreboard API (#386).";

/** `numberformat` changes only how Java draws the scores, which BE always shows as plain numbers (#810). */
export const numberFormatLoss = "scoreboard: BE に数値の書式（numberformat）がないため、書式を付けずに数値をそのまま表示する";
export const isNumberFormat = (nodes: readonly ParsedNode[]): boolean => nodes[1]?.name === "modify" && nodes.some(node => node.kind === "literal" && node.name === "numberformat");
