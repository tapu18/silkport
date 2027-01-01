// What the resource pack of the world makes of a text (#2069): fonts whose characters only move what follows, and translations.
// The rules are in docs/proposals/pack-text.md. The converter writes the table, and the runtime applies the same one.

export interface PackFont {
  /** What stands for the characters that only have an advance: nothing or blanks. */
  blanks: [shown: string, characters: string][];
  /** Characters of pictures that are too high for a line, which are left out. */
  large?: string;
}

export interface PackTexts {
  /** By full ID. */
  fonts: Record<string, PackFont>;
  /** Translation keys with one text in every language. */
  texts: Record<string, string>;
  /** Translation keys in the language files of the output, with the fonts that need a text of their own. */
  translated: Record<string, string[]>;
  /** The pack replaces the shader of texts, which takes the color for a position. */
  shader?: true;
}

export const DEFAULT_FONT = "minecraft:default";
export const fontId = (font: string | undefined): string => font === undefined ? DEFAULT_FONT : font.includes(":") ? font : `minecraft:${font}`;
const own = <T>(table: Record<string, T>, key: string): T | undefined => Object.hasOwn(table, key) ? table[key] : undefined;

const replacements = new WeakMap<PackFont, Map<string, string>>();
function replacementsOf(font: PackFont): Map<string, string> {
  let found = replacements.get(font);
  if (!found) {
    found = new Map(font.blanks.flatMap(([shown, characters]) => [...characters].map((character): [string, string] => [character, shown])));
    for (const character of font.large ?? "") found.set(character, "");
    replacements.set(font, found);
  }
  return found;
}

/** A text of this font without the characters that only Java can draw. `large` takes the pictures that are left out. */
export function drawPackText(text: string, font: PackFont | undefined, large?: (character: string) => void): string {
  if (!font) return text;
  const shown = replacementsOf(font);
  let out = "";
  for (const character of text) {
    out += shown.get(character) ?? character;
    if (large && font.large?.includes(character)) large(character);
  }
  return out;
}

/** The key that shows a translation in a font, in the language files of the output. */
export const fontKey = (key: string, font: string): string => `${key}@${font}`;
export function translatedKey(pack: PackTexts, key: string, font: string): string {
  return own(pack.translated, key)?.includes(font) ? fontKey(key, font) : key;
}

export const packFont = (pack: PackTexts | undefined, font: string | undefined): PackFont | undefined => pack && own(pack.fonts, fontId(font));
export const fixedText = (pack: PackTexts | undefined, key: string): string | undefined => pack && own(pack.texts, key);
/** Whether the color of a text in this font is a position for the shader. Texts of the default font keep theirs. */
export const placesByColor = (pack: PackTexts | undefined, font: string | undefined): boolean =>
  pack?.shader === true && fontId(font) !== DEFAULT_FONT && packFont(pack, font) !== undefined;

/** The literal parts of a translation and the indexes of its arguments. As in Java, one it cannot format is shown as it is. */
export function translationParts(template: string, count: number): (string | number)[] {
  const parts: (string | number)[] = [], pattern = /%(?:(\d+)\$)?([A-Za-z%]|$)/g;
  let at = 0, next = 0;
  for (const match of template.matchAll(pattern)) {
    const before = template.slice(at, match.index);
    if (before.includes("%")) return [template];
    if (before) parts.push(before);
    if (match[0] === "%%") parts.push("%");
    else {
      const index = match[1] === undefined ? next++ : Number(match[1]) - 1;
      if (match[2] !== "s" || index < 0 || index >= count) return [template];
      parts.push(index);
    }
    at = match.index + match[0].length;
  }
  const rest = template.slice(at);
  if (rest.includes("%")) return [template];
  return rest ? [...parts, rest] : parts;
}
