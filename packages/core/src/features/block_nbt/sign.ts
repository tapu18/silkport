// The text of signs as Java's block entity data (#1141). Shared by the converter and the game bundle.
// The rules are recorded in docs/findings/04-Script-API/1141-sign-text-nbt.md.
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { equalNbt } from "../../runtime/nbt-mutation.ts";
import type { SignRules } from "../../command/version.ts";
import { componentJson, componentList, normalizeComponent, unwrapElement } from "../text/component.ts";
import { lenientJson } from "../text/lenient-json.ts";
import { interpretNbt } from "../text/nbt-decode.ts";
import { toRawText, type RawTextPart } from "../text/rawtext.ts";
import { mapComponent } from "../text/resolve.ts";

export const signSides = ["front_text", "back_text"] as const;
export type SignSideKey = (typeof signSides)[number];
export const signOpKey = "allow_op_features";

export interface SignSideData {
  /** Four components, in the form that Java saves since 1.21.5. */
  messages: NbtTag[];
  filtered?: NbtTag[];
  color: string;
  glow: boolean;
}
export interface SignData extends Record<SignSideKey, SignSideData> { waxed: boolean; op: boolean }

/**
 * What the pack keeps of a side, as `serializeStorage` writes it. It holds while the sign shows `shown`; without it, for a
 * sign of the converted world, while the sign has the same characters.
 */
export interface KeptSignSide { nbt: string; shown?: string }
/** What the pack keeps of a sign. `id` is the Bedrock block type. */
export interface KeptSign extends Partial<Record<SignSideKey, KeptSignSide>> { id: string; op?: true }
/** By `signClickKey`. */
export type SignTextTable = [string, KeptSign][];

const LINES = 4;
/** Java's dye names in the order of their IDs. */
export const signColors = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"] as const;
const colors: ReadonlySet<string> = new Set(signColors);
const blank = nbt.string("");
export const blankSide = (): SignSideData => ({messages: Array<NbtTag>(LINES).fill(blank), color: "black", glow: false});

export const blankSign = (): SignData => ({front_text: blankSide(), back_text: blankSide(), waxed: false, op: false});

// ---- NBT ----

/** Java sorts the keys of the JSON it saves. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, part]) => [key, sorted(part)]));
}

/** Selected names carry a hover event, whose keys changed with the SNBT text of 1.21.5. */
function jsonHover(tag: NbtTag): NbtTag {
  if (tag.type === "list") return {...tag, value: tag.value.map(jsonHover)};
  if (tag.type !== "compound") return tag;
  const value = new Map([...tag.value].map(([key, part]): [string, NbtTag] => [key, jsonHover(part)]));
  const hover = value.get("hover_event");
  if (hover?.type === "compound" && hover.value.has("uuid")) {
    const {action, id, uuid, name} = Object.fromEntries(hover.value) as Record<string, NbtTag>;
    const ints = uuid?.type === "intArray" ? nbt.list("int", Array.from(uuid.value, nbt.int)) : uuid;
    value.delete("hover_event");
    value.set("hoverEvent", nbt.compound({...(action && {action}), contents: nbt.compound({...(id && {type: id}), ...(ints && {id: ints}), ...(name && {name})})}));
  }
  return nbt.compound(value);
}

const writeLines = (lines: readonly NbtTag[], json: boolean): NbtTag =>
  json ? nbt.list("string", lines.map(line => nbt.string(JSON.stringify(sorted(componentJson(jsonHover(line))))))) : componentList([...lines]);

export function signSideNbt({messages, filtered, color, glow}: SignSideData, json: boolean): NbtCompound {
  return nbt.compound({
    ...(filtered && {filtered_messages: writeLines(filtered, json)}), has_glowing_text: nbt.byte(Number(glow)), color: nbt.string(color), messages: writeLines(messages, json),
  });
}

/** The keys that Java saves for a sign, without its ID and position. */
export const signNbt = (sign: SignData, json: boolean): NbtCompound => nbt.compound({
  back_text: signSideNbt(sign.back_text, json), ...(sign.op && {[signOpKey]: nbt.byte(1)}), is_waxed: nbt.byte(Number(sign.waxed)), front_text: signSideNbt(sign.front_text, json),
});

const namedColor = /^(?:#[\da-f]{1,6}|black|dark_(?:blue|green|aqua|red|purple|gray)|gold|gray|blue|green|aqua|red|light_purple|yellow|white)$/i;
/** Java drops a color it does not know and keeps the rest of the line. */
function withoutUnknownColors(tag: NbtTag): NbtTag {
  if (tag.type === "list") return {...tag, value: tag.value.map(withoutUnknownColors)};
  if (tag.type !== "compound") return tag;
  return nbt.compound(new Map([...tag.value].flatMap(([key, part]): [string, NbtTag][] =>
    key === "color" && !(part.type === "string" && namedColor.test(part.value)) ? [] : [[key, key === "extra" || key === "with" || key === "" ? withoutUnknownColors(part) : part]])));
}

/** The component of one line, or undefined where Java cannot decode it. */
export function signLine(tag: NbtTag, json: boolean): NbtTag | undefined {
  const value = !json ? tag : tag.type === "string" ? lenientJson(tag.value) : undefined;
  const decoded = value && interpretNbt(withoutUnknownColors(value), false);
  return decoded && normalizeComponent(decoded);
}

function readLines(tag: NbtTag | undefined, json: boolean): NbtTag[] | undefined {
  // Java takes the first four of a longer list and refuses a shorter one.
  if (tag?.type !== "list" || tag.value.length < LINES) return;
  const lines = tag.value.slice(0, LINES).map(line => signLine(unwrapElement(line), json));
  return lines.every(line => line !== undefined) ? lines : undefined;
}

const flag = (tag: NbtTag | undefined): boolean => (typeof tag?.value === "number" || typeof tag?.value === "bigint") && Number(tag.value) !== 0;

function readSide(tag: NbtTag | undefined, json: boolean): SignSideData | undefined {
  if (tag?.type !== "compound") return;
  const messages = readLines(tag.value.get("messages"), json), color = tag.value.get("color");
  if (!messages) return;
  const filtered = readLines(tag.value.get("filtered_messages"), json);
  return {
    messages, color: color?.type === "string" && colors.has(color.value) ? color.value : "black", glow: flag(tag.value.get("has_glowing_text")),
    ...(filtered?.some((line, i) => !equalNbt(line, messages[i]!)) && {filtered}),
  };
}

/** Replaces the scores, selectors and values of a line by what they show now. It gives the line back where Java gives up. */
export type SignLineResolver = (line: NbtTag, rules: SignRules) => NbtTag;

/**
 * What Java holds after it loads edited data. A side it cannot decode becomes blank since 1.21.5 and stays as it was
 * before. Java resolves every line each time, but since 26.3 only on signs with `allow_op_features`.
 */
export function loadSign(root: NbtCompound, before: SignData, rules: SignRules, resolve: SignLineResolver = line => line): SignData {
  const op = flag(root.value.get(signOpKey)), resolves = !rules.gated || op;
  const side = (key: SignSideKey): SignSideData => {
    const read = readSide(root.value.get(key), rules.json) ?? (rules.json ? before[key] : blankSide());
    return resolves ? {...read, messages: read.messages.map(line => resolve(line, rules))} : read;
  };
  return {front_text: side("front_text"), back_text: side("back_text"), waxed: flag(root.value.get("is_waxed")), op: rules.gated && op};
}

// ---- The text that Bedrock shows ----

export type SignFace = string | {rawtext: RawTextPart[]};

/** A component that Java left unresolved shows no value, and a selector shows itself. */
const unresolved = (line: NbtTag): NbtTag => mapComponent(line, component => {
  if (component.value.has("text") || component.value.has("translate")) return;
  return component.value.has("score") || component.value.has("nbt") ? blank : component.value.get("selector");
});

/** What one line looks like in Bedrock. Throws for components that Bedrock has no text for. */
export function signLineParts(line: NbtTag): {parts: RawTextPart[]; warnings: string[]} {
  const {rawtext, issues} = toRawText(unresolved(line), {selector: () => ({ok: false, message: "看板ではセレクタを変換できない"})});
  const problem = issues.find(issue => issue.severity === "unsupported");
  if (problem) throw Error(problem.message);
  // Bedrock carries a style on to the next line.
  const styled = rawtext.rawtext.some(part => part.text?.includes("§"));
  return {parts: styled ? [...rawtext.rawtext, {text: "§r"}] : rawtext.rawtext, warnings: issues.map(issue => issue.message)};
}

/** The text of a side: a string, or a raw text where a line has a translated part. */
export function signFace({messages}: SignSideData): SignFace {
  const parts: RawTextPart[] = [];
  const add = (part: RawTextPart) => {
    const last = parts.at(-1);
    if (last?.text !== undefined && part.text !== undefined) last.text += part.text; else parts.push({...part});
  };
  messages.forEach((line, i) => {
    if (i) add({text: "\n"});
    signLineParts(line).parts.forEach(add);
  });
  return parts.length === 1 && parts[0]!.text !== undefined ? parts[0]!.text : {rawtext: parts};
}

const colorNames: Readonly<Record<string, string>> = {
  0: "black", 1: "dark_blue", 2: "dark_green", 3: "dark_aqua", 4: "dark_red", 5: "dark_purple", 6: "gold", 7: "gray", 8: "dark_gray", 9: "blue",
  a: "green", b: "aqua", c: "red", d: "light_purple", e: "yellow", f: "white",
};
const formatNames: Readonly<Record<string, string>> = {k: "obfuscated", l: "bold", m: "strikethrough", n: "underlined", o: "italic"};

/** The component that a shown line stands for, where nothing better is known. The reverse of `signLineParts`. */
function shownLine(line: string): NbtTag {
  if (!line.includes("§")) return nbt.string(line);
  const parts: NbtTag[] = [];
  let style: Record<string, NbtTag> = {}, text = "";
  const end = () => {
    if (text) parts.push(Object.keys(style).length ? nbt.compound({text: nbt.string(text), ...style}) : nbt.string(text));
    text = "";
  };
  for (let i = 0; i < line.length; i++) {
    const code = line[i] === "§" ? line[i + 1] : undefined;
    if (code === undefined || !(code === "r" || code in colorNames || code in formatNames)) { text += line[i]; continue; }
    end();
    if (code === "r") style = {};
    else style = code in colorNames ? {...style, color: nbt.string(colorNames[code]!)} : {...style, [formatNames[code]!]: nbt.byte(1)};
    i++;
  }
  end();
  if (parts.length < 2) return parts[0] ?? blank;
  // A styled first part would pass its style on to the others.
  return normalizeComponent(componentList(parts[0]!.type === "string" ? parts : [blank, ...parts]));
}

/** The side that a text on a Bedrock sign stands for, such as one that a player wrote or that the converted world holds. */
export function shownSide(text: string, color: string): SignSideData {
  const lines = text.split("\n");
  // Chunker ends every line with a newline, the last one too.
  if (lines.length === LINES + 1 && lines[LINES] === "") lines.pop();
  // Bedrock signs can hold more lines than Java's. The last one takes the rest.
  if (lines.length > LINES) lines.push(lines.splice(LINES - 1).join("\n"));
  while (lines.length < LINES) lines.push("");
  return {messages: lines.map(shownLine), color, glow: false};
}

/** The characters of a shown text. Chunker writes styles and empty lines in its own way. */
export const shownCharacters = (text: string): string => text.replace(/§./g, "").replace(/[^\S\n]+(?=\n|$)/g, "").replace(/\n+$/, "");

export const equalSignSide = (a: SignSideData, b: SignSideData): boolean => equalNbt(signSideNbt(a, false), signSideNbt(b, false));

/** Whether reading the shown text gives this side back, so that nothing else must be kept of it. */
export const shownExactly = (side: SignSideData, face: SignFace): boolean => typeof face === "string" && equalSignSide(side, shownSide(face, side.color));
