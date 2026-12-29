import { nbt, type NbtTag } from "../../nbt/nbt.ts";

const escapes: Record<string, string> = {b: "\b", f: "\f", n: "\n", r: "\r", t: "\t"};
const jsonNumber = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** Gson's lenient JSON, with which Java up to 1.21.4 reads the JSON text in NBT (#840, #1864). Undefined when it is not one value. */
export function lenientJson(text: string): NbtTag | undefined {
  let at = 0;
  const space = () => { while (/\s/.test(text[at] ?? "")) at++; };
  const take = (chars: string) => { space(); return at < text.length && chars.includes(text[at]!) ? text[at++] : undefined; };
  const string = (quote: string): string | undefined => {
    let value = "";
    for (; at < text.length; at++) {
      const c = text[at]!;
      if (c === quote) { at++; return value; }
      if (c !== "\\") { value += c; continue; }
      const escaped = text[++at] ?? "";
      if (escaped === "u") {
        const code = text.slice(at + 1, at + 5);
        if (!/^[\da-f]{4}$/i.test(code)) return;
        value += String.fromCharCode(parseInt(code, 16));
        at += 4;
      } else if (escaped in escapes) value += escapes[escaped];
      else if (escaped && "\n'\"\\/".includes(escaped)) value += escaped;
      else return;
    }
  };
  const word = () => {
    const start = at;
    while (at < text.length && !/[\s{}[\]:,/\;#=]/.test(text[at]!)) at++;
    return text.slice(start, at) || undefined;
  };
  const read = (): NbtTag | undefined => {
    if (take("[")) {
      const values: NbtTag[] = [];
      if (take("]")) return nbt.list("end", []);
      do {
        const value = read();
        if (!value) return;
        values.push(value);
      } while (take(",;"));
      return take("]") ? nbt.list(values[0]!.type, values) : undefined;
    }
    if (take("{")) {
      const entries = new Map<string, NbtTag>();
      if (take("}")) return {type: "compound", value: entries};
      do {
        const quote = take("\"'"), key = quote ? string(quote) : word();
        if (key === undefined || !take(":=")) return;
        const value = read();
        if (!value) return;
        entries.set(key, value);
      } while (take(",;"));
      return take("}") ? {type: "compound", value: entries} : undefined;
    }
    const quote = take("\"'");
    if (quote) {
      const value = string(quote);
      return value === undefined ? undefined : nbt.string(value);
    }
    const value = word();
    if (value === undefined || /^null$/i.test(value)) return;
    if (/^(?:true|false)$/i.test(value)) return nbt.byte(value.toLowerCase() === "true" ? 1 : 0);
    if (!jsonNumber.test(value)) return nbt.string(value);
    return Number.isInteger(Number(value)) ? nbt.int(Number(value)) : nbt.double(Number(value));
  };
  const value = read();
  space();
  return at === text.length ? value : undefined;
}
