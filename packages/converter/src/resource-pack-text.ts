// Fonts and language files of the resource pack bundled with a world, for the texts of commands (#2069).
// The rules are those of docs/proposals/pack-text.md. BDS checks neither the files nor the keys (#1760).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { drawPackText, fontId, fontKey, type PackFont, type PackTexts } from "@je2be/core";
import { MIN_ENGINE_VERSION } from "./bedrock-target.ts";
import type { PackEntries } from "./datapack-metadata.ts";
import { registerWorldPack, stableUuid } from "./world-packs.ts";

/** The advance of a blank in Java's default font. */
const BLANK = 4;
/** From this advance on, either way, a space moves to another part of the screen, which a line can only set apart. */
const JUMP = 8;
/** The highest picture that stays in a line. */
const MAX_HEIGHT = 64;
/** The languages of Bedrock (`languages.json` of its vanilla pack). Each gets the texts of en_us that its Java language lacks. */
const BEDROCK_LANGUAGES = ["en_US", "en_GB", "de_DE", "es_ES", "es_MX", "fr_FR", "fr_CA", "it_IT", "ja_JP", "ko_KR", "pt_BR", "pt_PT", "ru_RU", "zh_CN", "zh_TW",
  "nl_NL", "bg_BG", "cs_CZ", "da_DK", "el_GR", "fi_FI", "hu_HU", "id_ID", "nb_NO", "pl_PL", "sk_SK", "sv_SE", "tr_TR", "uk_UA"];
const FALLBACK = "en_us";

type Json = Record<string, unknown>;
type Language = ReadonlyMap<string, string>;
const isObject = (value: unknown): value is Json => value !== null && typeof value === "object" && !Array.isArray(value);

/** The texts that a world can show, for the output. */
export interface UsedPackTexts {
  table: PackTexts;
  /** Lines of the language files, by Bedrock's language code. Empty when no text depends on the language. */
  languages: Map<string, [key: string, text: string][]>;
  /** What is left out. */
  issues: string[];
}

function json(files: PackEntries, path: string): Json {
  const value: unknown = JSON.parse(files.get(path)!.toString("utf8").replace(/^\ufeff/, ""));
  if (!isObject(value)) throw new Error("JSON オブジェクトではない");
  return value;
}

/** Languages by their Java code. Every namespace adds to the same keys. */
function readLanguages(files: PackEntries, issues: string[]): Map<string, Map<string, string>> {
  const languages = new Map<string, Map<string, string>>();
  for (const path of [...files.keys()].sort()) {
    const code = /^assets\/[^/]+\/lang\/([a-z0-9_]+)\.json$/.exec(path)?.[1];
    if (!code) continue;
    try {
      const table = languages.get(code) ?? new Map<string, string>();
      languages.set(code, table);
      for (const [key, text] of Object.entries(json(files, path))) {
        // Java reads numeric formats as `%s`.
        if (typeof text === "string") table.set(key, text.replace(/%(\d+\$)?[\d.]*[df]/g, (_, index: string | undefined) => `%${index ?? ""}s`));
      }
    } catch (error) { issues.push(`言語ファイル ${path} を読み取れない: ${String(error)}`); }
  }
  return languages;
}

/** What each character of a font becomes. The first provider with a character draws it. */
function readFont(files: PackEntries, id: string, issues: string[]): PackFont {
  const shown = new Map<string, string | null | undefined>(), seen = new Set<string>();
  const add = (character: string, as: string | null | undefined) => { if (!shown.has(character)) shown.set(character, as); };
  const read = (font: string) => {
    const [namespace, name] = font.split(":") as [string, string], path = `assets/${namespace}/font/${name}.json`;
    if (seen.has(font) || !files.has(path)) return;
    seen.add(font);
    let providers: unknown;
    try { providers = json(files, path).providers; } catch (error) { issues.push(`フォント ${font} を読み取れない: ${String(error)}`); return; }
    for (const provider of Array.isArray(providers) ? providers.filter(isObject) : []) {
      const type = typeof provider.type === "string" ? provider.type.replace(/^minecraft:/, "") : "";
      if (type === "reference" && typeof provider.id === "string") read(fontId(provider.id));
      else if (type === "space" && isObject(provider.advances)) {
        for (const [character, advance] of Object.entries(provider.advances)) {
          if (typeof advance === "number") add(character, " ".repeat(Math.abs(advance) >= JUMP ? 2 : Math.max(0, Math.round(advance / BLANK))));
        }
      } else if (type === "bitmap" && Array.isArray(provider.chars)) {
        const large = typeof provider.height === "number" && provider.height > MAX_HEIGHT;
        for (const character of provider.chars.filter(row => typeof row === "string").join("")) if (character !== "\0") add(character, large ? null : undefined);
      }
    }
  };
  read(id);
  const blanks = new Map<string, string>();
  let large = "";
  for (const [character, as] of shown) {
    if (as === null) large += character;
    else if (as !== undefined && as !== character) blanks.set(as, (blanks.get(as) ?? "") + character);
  }
  return {blanks: [...blanks].sort(([a], [b]) => a.length - b.length), ...(large && {large})};
}

/** The names that texts in the data of a world can use: all that stand there in quotes, and those that a macro can complete. */
function usedNames(data: string, field: string): (name: string) => boolean {
  const quoted = new Set(data.match(/[^"'\\]+/g));
  for (const [, name] of data.matchAll(new RegExp(`${field}\\s*:\\s*([\\w.+-]+)`, "g"))) quoted.add(name!);
  const started = [...new Set([...data.matchAll(new RegExp(`${field}["'\\\\\\s:]*([^"'\\\\$,{}]*)\\$\\(`, "g"))].map(([, start]) => start!))];
  return name => started.some(start => name.startsWith(start)) || name.split(/["'\\]+/).every(part => !part || quoted.has(part));
}

const languageLine = (text: string) => text.replace(/\r/g, "").replace(/\n/g, "\\n").replace(/\t/g, " ");
const bedrockLanguage = (code: string) => code.replace(/_(.+)$/, (_, region: string) => `_${region.toUpperCase()}`);

export class ResourcePackTexts {
  /** All fonts and keys of the pack, to convert commands with. */
  readonly table: PackTexts;
  private readonly languages: ReadonlyMap<string, Language>;
  private readonly issues: string[] = [];

  constructor(files: PackEntries) {
    const fonts: PackTexts["fonts"] = {}, texts: PackTexts["texts"] = {}, translated: PackTexts["translated"] = {};
    for (const path of files.keys()) {
      const match = /^assets\/([^/]+)\/font\/(.+)\.json$/.exec(path);
      if (match) fonts[`${match[1]}:${match[2]}`] = readFont(files, `${match[1]}:${match[2]}`, this.issues);
    }
    const languages = readLanguages(files, this.issues), fallback: Language = languages.get(FALLBACK) ?? new Map();
    // A player can always choose the fallback language, also when the pack has nothing for it.
    if (languages.size) languages.set(FALLBACK, new Map(fallback));
    for (const key of new Set([...languages.values()].flatMap(table => [...table.keys()]))) {
      const values = new Set([...languages.values()].map(table => table.get(key) ?? fallback.get(key)));
      const [only] = values;
      if (values.size === 1) texts[key] = only!;
      else translated[key] = Object.entries(fonts).filter(([, font]) => [...values].some(text => text !== undefined && drawPackText(text, font) !== text)).map(([id]) => id);
    }
    this.languages = languages;
    const shader = [...files.keys()].some(path => /^assets\/minecraft\/shaders\/core\/rendertype_text\.(?:json|vsh|fsh)$/.test(path));
    this.table = {fonts, texts, translated, ...(shader && {shader})};
  }

  /** The part that the commands and storage of a world can use, or undefined when they use none. `data` holds both as JSON. */
  used(data: string): UsedPackTexts | undefined {
    const usesKey = usedNames(data, "translate"), usesFont = usedNames(data, "font");
    const pick = <T>(table: Record<string, T>, uses: (name: string) => boolean) => Object.fromEntries(Object.entries(table).filter(([name]) => uses(name)));
    const texts = pick(this.table.texts, usesKey);
    const fonts = pick(this.table.fonts, id => id === "minecraft:default" || usesFont(id) || id.startsWith("minecraft:") && usesFont(id.slice("minecraft:".length)));
    const translated = Object.fromEntries(Object.entries(pick(this.table.translated, usesKey)).map(([key, ids]) => [key, ids.filter(id => Object.hasOwn(fonts, id))]));
    if (![texts, fonts, translated].some(table => Object.keys(table).length)) return;

    const languages: UsedPackTexts["languages"] = new Map(), fallback = this.languages.get(FALLBACK);
    if (Object.keys(translated).length) for (const code of new Set([...BEDROCK_LANGUAGES, ...[...this.languages.keys()].map(bedrockLanguage)])) {
      const own = this.languages.get(code.toLowerCase());
      languages.set(code, Object.entries(translated).flatMap(([key, ids]) => {
        const text = own?.get(key) ?? fallback?.get(key);
        // Java shows the key itself, and so does Bedrock.
        if (text === undefined) return ids.map((id): [string, string] => [fontKey(key, id), key]);
        return [[key, text], ...ids.map((id): [string, string] => [fontKey(key, id), drawPackText(text, fonts[id])])] as [string, string][];
      }));
    }

    const issues = [...this.issues], shown = data + Object.values(texts).join("") + [...languages.values()].flat().map(([, text]) => text).join("");
    for (const [id, {large = ""}] of Object.entries(fonts)) {
      const lost = [...large].filter(character => shown.includes(character));
      if (lost.length) issues.push(`フォント ${id} の、1行に収まらない文字 ${lost.map(character => `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join("・")} は表示しない`);
    }
    if (this.table.shader && Object.keys(fonts).some(id => id !== "minecraft:default")) issues.push("文字のシェーダー（rendertype_text）は移さない。独自フォントの 16 進の色も、位置などの指定とみなして付けない");
    return {table: {fonts, texts, translated, ...(this.table.shader && {shader: true})}, languages, issues};
  }
}

/** Write the language files as a resource pack of the world. */
export function writeTextPack(worldDir: string, languages: UsedPackTexts["languages"]): void {
  if (!languages.size) return;
  const files: [string, string][] = [["languages.json", JSON.stringify([...languages.keys()])],
    ...[...languages].map(([code, lines]): [string, string] => [`${code}.lang`, lines.map(([key, text]) => `${key}=${languageLine(text)}\n`).join("")])];
  const dir = join(worldDir, "resource_packs", "je2be_text"), uuid = stableUuid(`text:${JSON.stringify(files)}`), version = [0, 1, 0];
  mkdirSync(join(dir, "texts"), {recursive: true});
  for (const [name, content] of files) writeFileSync(join(dir, "texts", name), content);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    format_version: 2,
    header: {name: "Silkport texts", description: "Translations of the Java resource pack", uuid, version, min_engine_version: MIN_ENGINE_VERSION},
    modules: [{type: "resources", uuid: stableUuid(`resources:${uuid}`), version}],
  }));
  registerWorldPack(worldDir, "resource", {pack_id: uuid, version});
}
