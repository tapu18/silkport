import type { CommandIR } from "../../command/parser.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { entityTarget, selectRuntimeEntities, type ExecutionContext } from "../../runtime/context.ts";
import { commandText, isDynamicText } from "./nbt-text.ts";
import { toRawText, type RawTextPart } from "./rawtext.ts";

/** What one player reads in the action bar. No parts: Java shows nothing for an empty text. */
export interface ActionBarText {
  player: string;
  text: RawTextPart[];
}

/**
 * What `title … actionbar` shows to each of its players, with scores, selectors and NBT resolved when it runs, as in
 * Java (#1847). Undefined for any other command, and for a text or targets that the runtime cannot resolve.
 */
export function actionBarTexts(state: RuntimeState, command: NonNullable<CommandIR["command"]>, context: ExecutionContext): ActionBarText[] | undefined {
  if (command.name !== "title" || !command.nodes.some(node => node.kind === "literal" && node.name === "actionbar")) return;
  const target = entityTarget(command.nodes.find(node => node.name === "targets")?.value);
  const value = command.nodes.find(node => node.value?.kind === "text")?.value;
  if (!target || value?.kind !== "text") return;
  const players = selectRuntimeEntities(state, context, target);
  if (!Array.isArray(players)) return;
  const dynamic = isDynamicText(value.value), result: ActionBarText[] = [];
  let shared: RawTextPart[] | undefined;
  for (const player of players) {
    if (player.type !== "minecraft:player" || player.name === undefined) return;
    if (!shared || dynamic) {
      let resolved;
      // A selector that the runtime does not support. Bedrock's own command still shows the text.
      try { resolved = commandText(state, value, context, player); } catch { return; }
      if ("error" in resolved) return;
      const {rawtext: {rawtext}, issues} = toRawText(resolved.text, {selector: () => ({ok: false, message: "unresolved selector"}), pack: state.packTexts});
      if (issues.some(issue => issue.severity === "unsupported")) return;
      shared = rawtext.every(part => part.text !== undefined && !part.text.replace(/§./g, "")) ? [] : rawtext;
    }
    result.push({player: player.name, text: shared});
  }
  return result;
}
