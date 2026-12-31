// #1760: the ways to show a text of a pack font in Bedrock, on plain JSON components. A sketch for comparing them, not the converter.

export interface Font {
  /** Advances of the `space` providers, in pixels of the font. */
  spaces: Record<string, number>;
  /** Heights of the `bitmap` providers' characters. */
  bitmaps: Record<string, number>;
}
export interface PackText { fonts: Record<string, Font>; languages: Record<string, Record<string, string>> }
export type Component = string | Component[] | {text?: string; translate?: string; color?: string; font?: string; extra?: Component[]};
/**
 * - `languages`: only the languages move, so keys show the characters of the pack.
 * - `letters`: spaces of the font become a few blanks or nothing, and the characters of pictures stay.
 * - `glyphs`: also the characters of pictures become private use characters, and pictures too large for a line are left out.
 */
export type Shape = "languages" | "letters" | "glyphs";
export const shapes: readonly Shape[] = ["languages", "letters", "glyphs"];

/** The advance of a blank in Java's default font. That of Bedrock is not measured. */
const BLANK = 4;
/** From this advance on, either way, a space moves to another part of the screen, which a line can only set apart. */
const JUMP = 8;
/** The highest picture that becomes a glyph. */
const MAX_HEIGHT = 64;
const FIRST_GLYPH = 0xe200;

/** One text for every language, or undefined when the languages differ. Java falls back to en_us. */
function translation(pack: PackText, key: string): string | undefined {
  const values = new Set(Object.values(pack.languages).map(table => table[key] ?? pack.languages.en_us?.[key]));
  return values.size === 1 ? [...values][0] : undefined;
}

/** The parts of a rawtext, without colors. */
export function showText(component: Component, pack: PackText, shape: Shape): ({text: string} | {translate: string})[] {
  const parts: ({text: string} | {translate: string})[] = [];
  const add = (text: string) => {
    const last = parts.at(-1);
    if (last && "text" in last) last.text += text;
    else if (text) parts.push({text});
  };
  const draw = (text: string, font: Font | undefined) => {
    if (!font || shape === "languages") return add(text);
    const pictures = Object.keys(font.bitmaps);
    for (const char of text) {
      const advance = font.spaces[char], height = font.bitmaps[char];
      if (advance !== undefined) add(" ".repeat(Math.abs(advance) >= JUMP ? 2 : Math.max(0, Math.round(advance / BLANK))));
      else if (shape === "letters" || height === undefined) { if (height === undefined || height <= MAX_HEIGHT) add(char); }
      else if (height <= MAX_HEIGHT) add(String.fromCodePoint(FIRST_GLYPH + pictures.indexOf(char)));
    }
  };
  const walk = (part: Component, inherited: string | undefined) => {
    if (typeof part === "string") return draw(part, pack.fonts[inherited ?? ""]);
    if (Array.isArray(part)) {
      // The first component is the parent of the others.
      const [first, ...rest] = part;
      if (first === undefined) return;
      const own = typeof first === "object" && !Array.isArray(first) ? first.font ?? inherited : inherited;
      walk(first, inherited);
      for (const next of rest) walk(next, own);
      return;
    }
    const name = part.font ?? inherited, font = pack.fonts[name ?? ""];
    if (part.text !== undefined) draw(part.text, font);
    else if (part.translate !== undefined) {
      const text = translation(pack, part.translate);
      if (text === undefined) parts.push({translate: part.translate});
      else draw(text, font);
    }
    for (const child of part.extra ?? []) walk(child, name);
  };
  walk(component, undefined);
  return parts;
}

/** A result screen in the form that maps use: pictures and digits placed by keys whose values are characters with an advance. */
export const samplePack: PackText = {
  fonts: {probe: {
    spaces: {"\u8001": -3, "\u8002": 16, "\u8003": -158, "\u8004": 100, "\u8005": -1},
    bitmaps: {A: 48, W: 48, I: 48, N: 48, "\u304f": 32, "3": 16, "\u7dd1": 9, "\u80cc": 256},
  }},
  languages: {
    en_us: {"probe:s.-3": "\u8001", "probe:s.16": "\u8002", "probe:s.-158": "\u8003", "probe:s.100": "\u8004", "probe:close": "Sneak to close"},
    ja_jp: {"probe:close": "スニークで閉じる"},
  },
};
export const sampleTexts: Record<string, Component> = {
  background: {text: "\u80cc", font: "probe"},
  result: [
    {text: "A", font: "probe"}, {translate: "probe:s.16"}, {text: "WIN"}, {translate: "probe:s.-158"}, {text: "\u304f"}, {translate: "probe:s.100"}, {text: "33"},
    {translate: "probe:s.-3"}, {text: "\u8005\u7dd1".repeat(8)}, {translate: "probe:close", font: "default"},
  ],
};
export const sampleCommand = (place: string, parts: object[]) => `titleraw @a ${place} ${JSON.stringify({rawtext: parts.length ? parts : [{text: ""}]})}`;
