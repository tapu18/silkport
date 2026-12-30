// The runtime values in sign texts that commands write (#1141).
import type { NbtPathNode } from "../../command/arguments.ts";
import type { NbtTag } from "../../nbt/nbt.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import type { Position } from "../../runtime/context.ts";
import { child } from "../../java/world.ts";
import { profileText } from "../text/components.ts";
import { commandText, isDynamicText, sampleText } from "../text/nbt-text.ts";
import { signLine, signLineParts, signSides, type SignLineResolver } from "./sign.ts";

/** Java resolves the lines of a sign without an executor, at the center of its block. */
export function signLineResolver(state: RuntimeState, dimension: string, position: Position): SignLineResolver {
  return (line, {json, compact}) => {
    if (!isDynamicText(line)) return line;
    const resolved = commandText(state, {kind: "text", format: json ? "json" : "snbt", value: line, ...(compact && {nbtText: "compact"})},
      {dimension, position: position.map(n => n + 0.5) as Position, rotation: [0, 0], anchor: "feet"});
    if ("text" in resolved) return resolved.text;
    // Java gives up on the line as well and keeps it unresolved.
    if (resolved.kept) return line;
    throw Error(resolved.error);
  };
}

const isSide = (key: string): boolean => (signSides as readonly string[]).includes(key);
export const writesSign = (path: readonly NbtPathNode[]): boolean => path[0]?.kind === "key" && isSide(path[0].key);

/** The lines that a literal writes whole. `path` starts below a filter of the root; without one the literal is merged into the root. */
function writtenLines(path: readonly NbtPathNode[] | undefined, value: NbtTag): NbtTag[] {
  const lists = (side: NbtTag | undefined) => ["messages", "filtered_messages"].flatMap(key => { const list = child(side, key); return list?.type === "list" ? list.value : []; });
  if (!path) return signSides.flatMap(key => lists(child(value, key)));
  if (!writesSign(path)) return [];
  const [, messages, line, ...rest] = path;
  if (!messages) return lists(value);
  if (messages.kind !== "key" || messages.key !== "messages" && messages.key !== "filtered_messages" || rest.length) return [];
  return line ? [value] : value.type === "list" ? value.value : [value];
}

/** Why the runtime cannot show a text that a literal writes to a sign, and what the shown text leaves out. */
export function signLiteral(path: readonly NbtPathNode[] | undefined, value: NbtTag, json: boolean): {reason?: string; warnings: string[]} {
  const warnings = new Set<string>();
  for (const written of writtenLines(path, value)) {
    // Java cannot decode such a line either, and drops the side or the change.
    const line = signLine(written, json);
    if (!line) continue;
    const sample = sampleText({kind: "text", format: json ? "json" : "snbt", value: line});
    if ("error" in sample) return {reason: `sign text: ${sample.error}`, warnings: []};
    try { for (const warning of signLineParts(sample.text).warnings) warnings.add(warning); }
    catch (error) { return {reason: `sign text: ${(error as Error).message}`, warnings: []}; }
    if (profileText(line).styles.has("click")) warnings.add("データの書き込みで付けた看板のクリック操作は登録しない");
  }
  const glows = path ? path[1]?.kind === "key" && path[1].key === "has_glowing_text" && writesSign(path) && Number(value.value) !== 0
    : signSides.some(key => Number(child(child(value, key), "has_glowing_text")?.value ?? 0) !== 0);
  if (glows) warnings.add("看板の発光は BE で見えない（NBT には残る）");
  return {warnings: [...warnings]};
}
