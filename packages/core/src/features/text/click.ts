import type { CommandIR } from "../../command/parser.ts";
import type { NbtTag } from "../../nbt/nbt.ts";
import type { CapabilityInput } from "../capability.ts";
import { profileText } from "./components.ts";

const stringOf = (tag: NbtTag | undefined) => tag?.type === "string" ? tag.value : undefined;

/** Only converter-validated commands are carried to the host. No client-supplied command text. */
export interface ClickChoice { label: string; command: string; permission: "operator" | "trigger"; native?: string }
export interface ClickText {
  /** A macro value fills the text (#1116): the choices shown come from the filled text, and `choices` holds the compiled fixed commands. */
  filled?: true;
  /** The delegated chat line. Absent for a text with nbt components, whose line is built when it runs (#840). */
  chat?: string;
  /** Lines added to such a chat. */
  hints?: string[];
  choices: ClickChoice[];
}
export function clickText(ir: CommandIR): ClickText | undefined {
  if (ir.command?.name !== "tellraw") return;
  const value = ir.command.nodes.find(n => n.value?.kind === "text")?.value;
  return value?.kind === "text" ? value.clicks : undefined;
}
/** A part of a text that has a click event, its own or an inherited one, in text order. */
export interface ClickPart {
  event: NbtTag;
  /** Absent for a part without fixed text. */
  label?: string;
  /** Whether the part shows a value instead of a fixed text. */
  dynamic: boolean;
}
export function clickParts(text: NbtTag): ClickPart[] {
  const parts: ClickPart[] = [];
  const eventOf = (c: Map<string, NbtTag>) => c.get("click_event") ?? c.get("clickEvent");
  // Click events are inherited across extra and array components.
  const walk = (tag: NbtTag, inherited?: NbtTag): void => {
    if (tag.type === "list") {
      const head = tag.value[0];
      const event = head?.type === "compound" ? eventOf(head.value) ?? inherited : inherited;
      tag.value.forEach((child, i) => walk(child, i ? event : inherited)); return;
    }
    if (tag.type === "compound" && tag.value.size === 1 && tag.value.has("")) return walk(tag.value.get("")!, inherited);
    const c = tag.type === "compound" ? tag.value : undefined;
    const event = (c && eventOf(c)) ?? inherited;
    const label = stringOf(c ? c.get("text") : tag);
    const dynamic = !!c && !label && [...profileText(tag).kinds].some(kind => kind !== "text" && kind !== "empty");
    if (event && (label || dynamic || event.type !== "compound")) parts.push({event, dynamic, ...(label && {label})});
    for (const key of ["extra", "with"]) {
      const children = c?.get(key);
      if (children?.type === "list") children.value.forEach(child => walk(child, event));
    }
  };
  walk(text);
  return parts;
}
/** What a click event does: its action, and the command or the destination that names it. */
export function clickAction(event: NbtTag): {action?: string; command?: string; hint?: string} {
  if (event.type !== "compound") return {};
  const read = (key: string) => stringOf(event.value.get(key));
  const action = read("action"), command = read("command") ?? read("value"), hint = command ?? read("url") ?? read("page");
  return {...(action !== undefined && {action}), ...(command !== undefined && {command}), ...(hint !== undefined && {hint})};
}
/** The line's plain text before its first choice, without the opening bracket: what tells this line from the others of a menu (#1392). */
export function clickCaption(ir: CommandIR): string {
  const value = ir.command?.nodes.find(n => n.value?.kind === "text")?.value;
  let caption = "";
  // Follows the inheritance of `prepareClickText`. Returns true at the first choice.
  const walk = (tag: NbtTag, inherited = false): boolean => {
    if (tag.type === "list") {
      const head = tag.value[0]?.type === "compound" ? tag.value[0].value : undefined;
      const event = inherited || !!(head?.has("click_event") || head?.has("clickEvent"));
      return tag.value.some((child, i) => walk(child, i ? event : inherited));
    }
    if (tag.type === "compound" && tag.value.size === 1 && tag.value.has("")) return walk(tag.value.get("")!, inherited);
    const c = tag.type === "compound" ? tag.value : undefined;
    const event = inherited || !!(c?.has("click_event") || c?.has("clickEvent"));
    const text = c ? c.get("text") : tag;
    if (text?.type === "string" && text.value) {
      if (event) return true;
      caption += text.value;
    }
    const extra = c?.get("extra");
    return extra?.type === "list" && extra.value.some(child => walk(child, event));
  };
  if (value?.kind === "text") walk(value.value);
  return caption.replace(/\s+/g, " ").replace(/[\s:：(（[［「【<]+$/, "").trim();
}
export const clickRuntime = {
  assess(input: CapabilityInput) {
    return {status: input.status === "parsed" && clickText(input.ir) ? "runtime" as const : "unsupported" as const,
      reason: "tellraw click form", warnings: [], requiredContext: ["executor"]};
  },
};
