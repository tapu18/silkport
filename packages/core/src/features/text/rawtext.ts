// Java のテキスト（JSON / SNBT の text component）を BE の rawtext に変える（docs/design/conversion.md、#62）。
// 書式は BE の § コードで表す。クリック・ホバーは BE にないため落とし、警告にする（UI の再設計は 5.9）。
// BE が rawtext を受理することは BDS で実測した（rewrite.servers.test.ts、成分の種類ごとの成功件数は text.servers.test.ts、#347）。
// 見た目の一致は未確認（層4、#114）。成分の頻度は docs/text-components.md。
import type { NbtTag } from "../../nbt/nbt.ts";
import { nbtTextRuntimeReason } from "./components.ts";
import { drawPackText, fixedText, fontId, packFont, placesByColor, translatedKey, translationParts, type PackTexts } from "./pack-text.ts";

export interface RawTextPart {
  text?: string;
  translate?: string;
  with?: { rawtext: RawTextPart[] };
  score?: { name: string; objective: string };
  selector?: string;
}

export interface RawText {
  rawtext: RawTextPart[];
}

export interface TextIssue {
  severity: "unsupported" | "warning";
  message: string;
}

export interface RawTextOptions {
  /** テキスト中のセレクタ（`selector` の値）を BE の書き方に変える。変えられなければ undefined と理由 */
  selector: (selector: string) => { ok: true; value: string } | { ok: false; message: string };
  /** ワールドに同梱されたリソースパックのフォントと翻訳（#2069） */
  pack?: PackTexts | undefined;
}

/** 色の名前 → § コード */
const COLORS: Record<string, string> = {
  black: "0", dark_blue: "1", dark_green: "2", dark_aqua: "3", dark_red: "4", dark_purple: "5", gold: "6", gray: "7",
  dark_gray: "8", blue: "9", green: "a", aqua: "b", red: "c", light_purple: "d", yellow: "e", white: "f",
};
/** 16色の RGB（Java の書式コードの色。16進の色を近い色に寄せるため） */
const PALETTE: [string, number][] = [
  ["0", 0x000000], ["1", 0x0000aa], ["2", 0x00aa00], ["3", 0x00aaaa], ["4", 0xaa0000], ["5", 0xaa00aa], ["6", 0xffaa00], ["7", 0xaaaaaa],
  ["8", 0x555555], ["9", 0x5555ff], ["a", 0x55ff55], ["b", 0x55ffff], ["c", 0xff5555], ["d", 0xff55ff], ["e", 0xffff55], ["f", 0xffffff],
];
const FORMATS: [string, string][] = [["obfuscated", "k"], ["bold", "l"], ["strikethrough", "m"], ["underlined", "n"], ["italic", "o"]];
/** 落としても文字は残るもの */
const DROPPED = new Set(["click_event", "clickEvent", "hover_event", "hoverEvent", "insertion", "font", "shadow_color"]);
const CONTENT_KEYS = new Set(["text", "translate", "with", "fallback", "score", "selector", "separator", "keybind", "nbt", "object", "type", "extra",
  // nbt・object のテキストの付属のキー（中身は未対応として報告する）
  "storage", "entity", "block", "interpret", "source", "plain", "atlas", "sprite", "player", "hat"]);

interface Style {
  color?: string;
  /** `color` は 16 進の色から寄せたもの */
  hex?: boolean;
  font?: string;
  formats: Set<string>;
}

type Segment = { style: Style; part: RawTextPart };

function nearestColor(hex: number): string {
  let best = "f";
  let bestDist = Infinity;
  for (const [code, rgb] of PALETTE) {
    const d = [16, 8, 0].reduce((n, s) => n + (((hex >> s) & 255) - ((rgb >> s) & 255)) ** 2, 0);
    if (d < bestDist) [best, bestDist] = [code, d];
  }
  return best;
}

const asString = (t: NbtTag | undefined): string | undefined => (t?.type === "string" ? t.value : undefined);
const asBool = (t: NbtTag | undefined): boolean | undefined =>
  t === undefined ? undefined : t.type === "byte" || t.type === "int" || t.type === "short" ? t.value !== 0 : t.type === "string" ? t.value === "true" : undefined;

/** 表示できないことの多い文字なので、符号位置も書く */
const characterName = (character: string): string => {
  const code = character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
  return /\p{C}/u.test(character) ? `U+${code}` : `${character}（U+${code}）`;
};

function styleCodes(s: Style): string {
  return (s.color ? `§${s.color}` : "") + FORMATS.filter(([k]) => s.formats.has(k)).map(([, c]) => `§${c}`).join("");
}

function sameStyle(a: Style, b: Style): boolean {
  return a.color === b.color && a.formats.size === b.formats.size && [...a.formats].every((f) => b.formats.has(f));
}

/** Java のテキストを rawtext に変える。unsupported があれば変換できない */
export function toRawText(value: NbtTag, opts: RawTextOptions): { rawtext: RawText; issues: TextIssue[] } {
  const issues: TextIssue[] = [];
  const note = (severity: TextIssue["severity"], message: string): void => {
    if (!issues.some((i) => i.message === message)) issues.push({ severity, message });
  };
  const segments: Segment[] = [];
  const { pack } = opts;
  const push = (out: Segment[], style: Style, part: RawTextPart): void => {
    const { color: _, ...plain } = style;
    out.push({ style: style.hex && placesByColor(pack, style.font) ? plain : style, part });
  };
  const pushText = (out: Segment[], style: Style, text: string): void => {
    const large = new Set<string>();
    const shown = drawPackText(text, packFont(pack, style.font), (character) => large.add(character));
    if (large.size) note("warning", `フォント ${fontId(style.font)} の、1行に収まらない文字 ${[...large].map(characterName).join("・")} を落とした`);
    if (shown || !text) push(out, style, { text: shown });
  };

  const walk = (tag: NbtTag, parent: Style, out: Segment[]): void => {
    if (tag.type === "string") {
      pushText(out, parent, tag.value);
      return;
    }
    if (tag.type === "byte" || tag.type === "short" || tag.type === "int" || tag.type === "float" || tag.type === "double") {
      pushText(out, parent, String(tag.value));
      return;
    }
    if (tag.type === "long") {
      pushText(out, parent, String(tag.value));
      return;
    }
    if (tag.type === "list") {
      // 配列は、先頭の要素を親にして残りをその extra とみなす（Java の決まり）
      const [first, ...rest] = tag.value;
      if (!first) return;
      // 型の混ざったリストの要素はキーが空の compound に包まれるため、先頭は包みを外してから親にする
      const head = first.type === "compound" && first.value.size === 1 && first.value.has("") ? first.value.get("")! : first;
      if (head.type === "compound") {
        const extra = head.value.get("extra");
        const merged = new Map(head.value);
        merged.set("extra", { type: "list", elementType: "compound", value: [...(extra?.type === "list" ? extra.value : []), ...rest] });
        walk({ type: "compound", value: merged }, parent, out);
      } else {
        walk(head, parent, out);
        for (const r of rest) walk(r, parent, out);
      }
      return;
    }
    if (tag.type === "compound" && tag.value.size === 1 && tag.value.has("")) {
      // 型の混ざったリストの要素は、キーが空の compound に包まれる（SNBT の決まり）
      walk(tag.value.get("")!, parent, out);
      return;
    }
    if (tag.type !== "compound") {
      note("unsupported", `テキストとして読めない値（${tag.type}）`);
      return;
    }
    const c = tag.value;
    const style: Style = { ...parent, formats: new Set(parent.formats) };
    const font = asString(c.get("font"));
    if (font !== undefined) style.font = font;
    const color = asString(c.get("color"));
    if (color !== undefined) {
      if (color === "reset" || COLORS[color]) delete style.hex;
      if (color === "reset") delete style.color;
      else if (COLORS[color]) style.color = COLORS[color];
      else if (/^#[0-9a-fA-F]{1,6}$/.test(color)) {
        style.color = nearestColor(parseInt(color.slice(1), 16));
        style.hex = true;
        note("warning", placesByColor(pack, style.font) ? `16進の色 ${color} を落とした（同梱パックのシェーダーが位置などの指定に使う）` : `16進の色 ${color} を近い書式コードの色に寄せた`);
      } else note("warning", `不明な色 '${color}' を無視した`);
    }
    for (const [k] of FORMATS) {
      const b = asBool(c.get(k));
      if (b === true) style.formats.add(k);
      else if (b === false) style.formats.delete(k);
    }
    for (const key of c.keys()) {
      if (DROPPED.has(key)) note("warning", `BE にない '${key}' を落とした`);
      else if (!CONTENT_KEYS.has(key) && !COLORS[key] && !FORMATS.some(([f]) => f === key) && key !== "color") note("warning", `未知のキー '${key}' を無視した`);
    }
    if (c.has("text")) {
      const t = c.get("text")!;
      pushText(out, style, t.type === "string" ? t.value : String(t.value));
    } else if (c.has("translate")) {
      const key = asString(c.get("translate")) ?? "";
      const withTag = c.get("with");
      const fixed = fixedText(pack, key);
      if (fixed !== undefined) {
        // どの言語でも同じ文は、その場で文字にする。引数は翻訳の書式を受け継ぐ
        const args = withTag?.type === "list" ? withTag.value : [];
        for (const piece of translationParts(fixed, args.length)) {
          if (typeof piece === "string") pushText(out, style, piece);
          else walk(args[piece]!, style, out);
        }
        if (!fixed) pushText(out, style, "");
        walkExtra(c, style, out);
        return;
      }
      const translated = pack && Object.hasOwn(pack.translated, key);
      if (!translated) note("warning", `翻訳キー '${key}' は BE で同じ文になるとは限らない`);
      const part: RawTextPart = { translate: translated ? translatedKey(pack, key, fontId(style.font)) : key };
      if (withTag?.type === "list" && withTag.value.length) {
        const args: RawTextPart[] = [];
        for (const w of withTag.value) {
          const inner: Segment[] = [];
          walk(w, { ...(style.font !== undefined && { font: style.font }), formats: new Set() }, inner);
          // 引数1つは rawtext の1要素にしかできないため、書式つきの複数の部分は文字列にまとめられない
          if (inner.length === 1 && inner[0]!.style.formats.size === 0 && !inner[0]!.style.color) args.push(inner[0]!.part);
          else if (inner.every((s) => s.part.text !== undefined)) args.push({ text: inner.map((s) => styleCodes(s.style) + s.part.text).join("§r") });
          else note("unsupported", "翻訳の引数に、複数の部分からなるスコアやセレクタがある");
        }
        part.with = { rawtext: args };
      }
      push(out, style, part);
    } else if (c.has("score")) {
      const s = c.get("score");
      const name = asString(s?.type === "compound" ? s.value.get("name") : undefined);
      const objective = asString(s?.type === "compound" ? s.value.get("objective") : undefined);
      if (name === undefined || objective === undefined) note("unsupported", "score の name か objective がない");
      else {
        let holder = name;
        if (name.startsWith("@")) {
          const r = opts.selector(name);
          if (r.ok) holder = r.value;
          else note("unsupported", `score の対象のセレクタ: ${r.message}`);
        }
        push(out, style, { score: { name: holder, objective } });
      }
    } else if (c.has("selector")) {
      const r = opts.selector(asString(c.get("selector")) ?? "");
      if (r.ok) push(out, style, { selector: r.value });
      else note("unsupported", `テキストのセレクタ: ${r.message}`);
      if (c.has("separator")) note("warning", "selector の separator は BE にないため落とした");
    } else if (c.has("keybind")) {
      note("unsupported", "keybind は BE にない");
    } else if (c.has("nbt")) {
      note("unsupported", nbtTextRuntimeReason);
    } else if (c.has("object")) {
      note("unsupported", "object のテキストは BE にない");
    } else if (!c.has("extra")) {
      note("unsupported", "中身（text・translate・score・selector）のないテキスト");
    }
    walkExtra(c, style, out);
  };
  const walkExtra = (c: ReadonlyMap<string, NbtTag>, style: Style, out: Segment[]): void => {
    const extra = c.get("extra");
    if (extra?.type === "list") for (const e of extra.value) walk(e, style, out);
  };

  walk(value, { formats: new Set() }, segments);

  // 書式が変わるところで §r と新しい書式を入れ、隣り合う文字列はつなげる
  const parts: RawTextPart[] = [];
  let current: Style = { formats: new Set() };
  const append = (text: string): void => {
    const last = parts[parts.length - 1];
    if (last && last.text !== undefined && Object.keys(last).length === 1) last.text += text;
    else parts.push({ text });
  };
  for (const seg of segments) {
    if (!sameStyle(seg.style, current)) {
      const codes = styleCodes(seg.style);
      const plainBefore = !current.color && current.formats.size === 0;
      // 色コードが書式を消すかは版によって違い得るため、書式が変わるたびに §r で消してから付け直す
      const prefix = (plainBefore ? "" : "§r") + codes;
      if (prefix) append(prefix);
      current = seg.style;
    }
    if (seg.part.text !== undefined && Object.keys(seg.part).length === 1) append(seg.part.text);
    else parts.push(seg.part);
  }
  if (parts.length === 0) parts.push({ text: "" });
  return { rawtext: { rawtext: parts }, issues };
}

/** rawtext を文字列にする。BE の構文と同じく JSON で書く */
export function formatRawText(r: RawText): string {
  return JSON.stringify(r);
}
