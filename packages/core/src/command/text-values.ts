// Which values Java's text codec takes (#430). commands.json only says that an argument is a text, so without this check the
// converter would convert lines that Java rejects. What each release takes was measured with
// packages/bridge/src/text-values.servers.test.ts. A value that needs a registry (the item of a hover) is not checked.
import type { NbtTag } from "../nbt/nbt.ts";
import type { TextFormat } from "./arguments.ts";
import { isEarlierJavaRelease } from "./java-release.ts";
import { uuidToInts } from "./snbt.ts";

export interface TextReaders {
  /** Whether Java reads the start of this text, or all of it, as a selector or a name. */
  selector(text: string, whole: boolean): boolean;
  path(text: string, whole: boolean): boolean;
  /** `x y z`, as a block position. */
  position(text: string): boolean;
}

type Fields = Map<string, unknown>;

class Rejected extends Error {}
const reject = (reason: string): never => { throw new Rejected(reason); };

const COLORS = new Set(["black", "dark_blue", "dark_green", "dark_aqua", "dark_red", "dark_purple", "gold", "gray", "dark_gray", "blue", "green", "aqua", "red", "light_purple", "yellow", "white"]);
const FLAGS = ["bold", "italic", "underlined", "strikethrough", "obfuscated"];
const LEGACY_CLICKS = new Set(["open_url", "run_command", "suggest_command", "change_page", "copy_to_clipboard"]);
const CONTENTS = ["text", "translatable", "keybind", "score", "selector", "nbt", "object"] as const;
type Content = (typeof CONTENTS)[number];
/** From this release Java reads a selector, path or position to its end, and checks the count of a hover's item and an object's fallback. */
const STRICT = "26.1";

/** NBT or parsed JSON as plain values. A JSON null is an absent field, and the wrapper of a mixed list is not part of the text. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") return new Map(Object.entries(value).filter(([, field]) => field !== null).map(([key, field]) => [key, plain(field)]));
  return value;
}
function plainTag(tag: NbtTag): unknown {
  switch (tag.type) {
    case "compound": return new Map([...tag.value].map(([key, field]) => [key, plainTag(field)]));
    case "list": return tag.value.map(part => plainTag(part.type === "compound" && part.value.size === 1 ? part.value.get("") ?? part : part));
    case "byteArray": case "intArray": case "longArray": return Array.from<number | bigint, number>(tag.value, Number);
    case "long": return Number(tag.value);
    default: return tag.value;
  }
}

const shown = (value: unknown): string => {
  const text = value instanceof Map ? "{…}" : Array.isArray(value) ? "[…]" : String(value);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};
const string = (value: unknown, field: string): string => typeof value === "string" ? value : reject(`${field} が文字列でない`);
const fields = (value: unknown, field: string): Fields => value instanceof Map ? value as Fields : reject(`${field} が複合タグでない`);
const isLocation = (value: unknown): value is string => typeof value === "string" && /^(?:[a-z0-9_.-]*:)?[a-z0-9_./-]*$/.test(value);
const isUuid = (value: unknown): boolean => typeof value === "string" ? uuidToInts(value) !== undefined
  : Array.isArray(value) && value.length === 4 && value.every(part => typeof part === "number");

class Checker {
  private readonly readers: TextReaders;
  private readonly since: (release: string) => boolean;
  /** Without a release, a JSON text may be of any that writes them, so only what all of them reject is rejected. */
  private readonly anyJson: boolean;

  constructor(format: TextFormat, version: string | undefined, readers: TextReaders) {
    this.readers = readers;
    this.anyJson = version === undefined && format === "json";
    this.since = release => version === undefined ? format === "snbt" : !isEarlierJavaRelease(version, release);
  }

  private accepts(check: () => void): boolean {
    try { check(); return true; } catch (error) {
      if (error instanceof Rejected) return false;
      throw error;
    }
  }

  private color(value: unknown): void {
    const name = string(value, "color");
    if (COLORS.has(name)) return;
    const hex = /^#([+-]?[\da-f]+)$/i.exec(name)?.[1], rgb = hex === undefined ? NaN : parseInt(hex, 16);
    if (!(rgb >= 0 && rgb <= 0xffffff)) reject(`色 '${shown(name)}' がない`);
  }
  private flag(value: unknown, field: string): void {
    // The JSON codec of 1.20.5 took over the difference between numbers and booleans, which NBT does not have.
    const number = typeof value === "number" && (this.anyJson || !this.since("1.20.5") || this.since("1.21.5"));
    if (typeof value !== "boolean" && !number) reject(`${field} が真偽値でない`);
  }
  private shadow(value: unknown): void {
    if (typeof value !== "number" && !(Array.isArray(value) && value.length === 4 && value.every(part => typeof part === "number"))) reject("shadow_color が数か4つの数でない");
  }

  private legacyClick(value: unknown): void {
    const event = fields(value, "clickEvent"), action = string(event.get("action"), "clickEvent の action");
    if (!LEGACY_CLICKS.has(action)) reject(`clickEvent の action '${shown(action)}' がない`);
    string(event.get("value"), "clickEvent の value");
  }
  private legacyHover(value: unknown): void {
    const event = fields(value, "hoverEvent"), action = string(event.get("action"), "hoverEvent の action");
    if (!["show_text", "show_item", "show_entity"].includes(action)) reject(`hoverEvent の action '${shown(action)}' がない`);
    const contents = event.get("contents");
    // `value` stands in for contents that Java does not read. For an item or an entity it is SNBT in a text, which is not checked.
    if (event.has("value") && (action !== "show_text" || this.accepts(() => this.component(event.get("value"))))) return;
    if (action === "show_text") return this.component(contents);
    if (action === "show_item") {
      if (typeof contents !== "string") string(fields(contents, "hoverEvent の contents").get("id"), "hoverEvent のアイテムの id");
      return;
    }
    const entity = fields(contents, "hoverEvent の contents");
    string(entity.get("type"), "hoverEvent のエンティティの type");
    if (!isUuid(entity.get("id"))) reject("hoverEvent のエンティティの id が UUID でない");
  }

  private click(value: unknown): void {
    const event = fields(value, "click_event"), action = string(event.get("action"), "click_event の action");
    const text = (key: string) => string(event.get(key), `click_event の ${key}`);
    switch (action) {
      case "run_command": case "suggest_command":
        if (/[§\0-\x1f\x7f]/.test(text("command"))) reject("click_event の command に使えない文字がある");
        return;
      case "open_url":
        if (!/^https?:(?:[^\s"<>[\]\\^`{|}%]|%[\da-f]{2})+$/i.test(text("url"))) reject("click_event の url が http か https の URL でない");
        return;
      case "copy_to_clipboard": text("value"); return;
      case "change_page": {
        const page = event.get("page");
        if (typeof page !== "number" || page < 1) reject("click_event の page が1以上の数でない");
        return;
      }
      case "custom": case "show_dialog":
        if (!this.since("1.21.6")) break;
        if (action === "custom" && !isLocation(event.get("id"))) reject("click_event の id が ID でない");
        if (action === "show_dialog" && !event.has("dialog")) reject("click_event に dialog がない");
        return;
    }
    reject(`click_event の action '${shown(action)}' がない`);
  }
  private hover(value: unknown): void {
    const event = fields(value, "hover_event"), action = string(event.get("action"), "hover_event の action");
    if (action === "show_text") {
      if (!event.has("value")) reject("hover_event に value がない");
      return this.component(event.get("value"));
    }
    if (action !== "show_item" && action !== "show_entity") reject(`hover_event の action '${shown(action)}' がない`);
    if (!isLocation(event.get("id"))) reject("hover_event の id が ID でない");
    if (action === "show_item") {
      const count = event.get("count");
      if (/^(?:minecraft:)?air$/.test(event.get("id") as string)) reject("hover_event のアイテムが空気");
      if (this.since(STRICT) && count !== undefined && !(typeof count === "number" && count >= 1 && count < 100)) reject("hover_event の count が1から99の数でない");
      return;
    }
    if (!isUuid(event.get("uuid"))) reject("hover_event の uuid が UUID でない");
    if (event.has("name")) this.component(event.get("name"));
  }

  style(style: Fields): void {
    const each = (key: string, check: (value: unknown) => void) => { if (style.has(key)) check(style.get(key)); };
    each("color", value => this.color(value));
    for (const flag of FLAGS) each(flag, value => this.flag(value, flag));
    each("insertion", value => string(value, "insertion"));
    each("font", value => { if (!isLocation(value)) reject("font が ID でない"); });
    if (this.since("1.21.4")) each("shadow_color", value => this.shadow(value));
    // Each side ignores the keys of the other.
    if (this.since("1.21.5")) {
      each("click_event", value => this.click(value));
      each("hover_event", value => this.hover(value));
    } else {
      each("clickEvent", value => this.legacyClick(value));
      each("hoverEvent", value => this.legacyHover(value));
    }
  }

  private content(kind: Content, text: Fields): void {
    const required = (key: string) => string(text.get(key), key);
    switch (kind) {
      case "text": required("text"); return;
      case "keybind": required("keybind"); return;
      case "translatable": {
        required("translate");
        const args = text.get("with");
        if (args === undefined) return;
        if (!Array.isArray(args)) return reject("with がリストでない");
        for (const arg of args) if (typeof arg !== "number" && typeof arg !== "boolean") this.component(arg);
        return;
      }
      case "score": {
        const score = fields(text.get("score"), "score");
        for (const key of ["name", "objective"]) string(score.get(key), `score の ${key}`);
        return;
      }
      case "selector": {
        const selector = required("selector");
        if (this.since("1.21.2") && !this.readers.selector(selector, this.since(STRICT))) reject(`セレクタ '${shown(selector)}' を読めない`);
        if (text.has("separator")) this.component(text.get("separator"));
        return;
      }
      case "nbt": {
        const path = required("nbt"), whole = this.since(STRICT);
        if (!this.readers.path(path, whole)) reject(`NBT のパス '${shown(path)}' を読めない`);
        const sources: Record<string, (value: string) => boolean> = {
          entity: value => !whole || this.readers.selector(value, true),
          block: value => !whole || this.readers.position(value),
          storage: isLocation,
        };
        const named = text.get("source"), readable = Object.keys(sources).filter(source => {
          const value = text.get(source);
          return typeof value === "string" && sources[source]!(value);
        });
        if (named === undefined ? !readable.length : !readable.includes(named as string)) reject("nbt の読み先（entity・block・storage）を読めない");
        if (whole && text.get("plain") && text.get("interpret") && typeof text.get("plain") === "number" && typeof text.get("interpret") === "number") reject("interpret と plain は一緒に使えない");
        return;
      }
      case "object": {
        const sprite = () => { if (!isLocation(text.get("sprite")) || text.has("atlas") && !isLocation(text.get("atlas"))) reject("sprite か atlas が ID でない"); };
        const player = () => {
          const profile = text.get("player");
          const name = profile instanceof Map ? profile.get("name") ?? "" : profile;
          if (typeof name !== "string" || !/^[!-~]{0,16}$/.test(name)) reject("player がプレイヤーの名前でない");
          if (profile instanceof Map && profile.has("id") && !isUuid(profile.get("id"))) reject("player の id が UUID でない");
          if (text.has("hat") && typeof text.get("hat") !== "number") reject("hat が真偽値でない");
        };
        const object = text.get("object");
        if (object === "atlas") sprite();
        else if (object === "player") player();
        else if (object !== undefined) reject(`object '${shown(object)}' がない`);
        else if (!this.accepts(sprite)) player();
        if (text.has("fallback") && this.since(STRICT)) this.component(text.get("fallback"));
      }
    }
  }

  component(value: unknown): void {
    if (typeof value === "string") return;
    if (Array.isArray(value)) {
      if (!value.length) reject("空のリスト");
      for (const part of value) this.component(part);
      return;
    }
    if (!(value instanceof Map)) return reject(value === undefined || value === null ? "テキストがない" : `'${shown(value)}' は文字列でもテキストの複合タグでもない`);
    const text = value as Fields, type = text.get("type"), kinds = CONTENTS.filter(kind => kind !== "object" || this.since("1.21.9"));
    if (type !== undefined) {
      if (!kinds.includes(type as Content)) reject(`テキストの type '${shown(type)}' がない`);
      this.content(type as Content, text);
    } else {
      // Java takes the first kind that it can read, and complains only when there is none.
      let reason: string | undefined;
      if (!kinds.some(kind => {
        try { this.content(kind, text); return true; } catch (error) {
          if (!(error instanceof Rejected)) throw error;
          if (text.has(kind === "translatable" ? "translate" : kind)) reason ??= error.message;
          return false;
        }
      })) reject(reason ?? "中身（text・translate・score など）がない");
    }
    this.style(text);
    if (text.has("extra")) {
      const extra = text.get("extra");
      if (!Array.isArray(extra) || !extra.length) return reject("extra が空でないリストでない");
      this.component(extra);
    }
  }
}

export type TextSource = { json: unknown } | { tag: NbtTag };

/**
 * Why Java rejects this text, or undefined when nothing is known against it. `format` and `version` are those of the command;
 * 1.20.2 and earlier read more leniently (lenient-text.ts).
 */
export function textRejection(source: TextSource, kind: "component" | "style", format: TextFormat, version: string | undefined, readers: TextReaders): string | undefined {
  const value = "json" in source ? plain(source.json) : plainTag(source.tag);
  const checker = new Checker(format, version, readers);
  try {
    if (kind === "component") checker.component(value);
    else checker.style(fields(value, "書式"));
  } catch (error) {
    if (error instanceof Rejected) return error.message;
    throw error;
  }
  return undefined;
}
