import { triggerFailures } from "@je2be/core/host";

const messages = new Map<string, string>([
  [triggerFailures.unprimed, "この操作は、まだ有効になっていないか、すでに使用済みです。もう一度有効になってから実行してください。"],
  [triggerFailures.invalid, "この操作のスコアは trigger 型ではないため、実行できません。"],
  [triggerFailures.unknown, "この操作のスコアが見つからないため、実行できません。"],
]);

/** What a player reads when their own `trigger` failed (#884). Undefined for failures Java's `trigger` does not have. */
export const triggerFailureMessage = (error: string): string | undefined => messages.get(error);
