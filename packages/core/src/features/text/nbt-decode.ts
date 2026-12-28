// The component that `interpret` reads from an NBT value (#840). Java shows nothing for a value it cannot decode as a
// whole. Recorded per version in packages/runtime-host/src/text-nbt-versions.java.json.
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { componentList, normalizeComponent, unwrapElement } from "./component.ts";
import { textKind } from "./components.ts";
import { lenientJson } from "./lenient-json.ts";
import { compactText } from "./nbt-format.ts";

const colors = new Set(["black", "dark_blue", "dark_green", "dark_aqua", "dark_red", "dark_purple", "gold", "gray", "dark_gray", "blue", "green", "aqua", "red", "light_purple", "yellow", "white"]);
const flags = ["bold", "italic", "underlined", "strikethrough", "obfuscated"];
/** The content key that `type` selects. */
const typed: Record<string, string> = {text: "text", translatable: "translate", score: "score", selector: "selector", keybind: "keybind", nbt: "nbt", object: "object"};
const isNumber = (tag: NbtTag): boolean => typeof tag.value === "number" || typeof tag.value === "bigint";

function decodeList(tag: NbtTag, accept: (tag: NbtTag) => NbtTag | undefined): NbtTag[] | undefined {
  if (tag.type !== "list") return;
  const values = tag.value.map(part => accept(unwrapElement(part)));
  return values.every(value => value !== undefined) ? values : undefined;
}

function decodeCompound(tag: NbtCompound, json: boolean): NbtTag | undefined {
  const value = new Map(tag.value);
  const type = value.get("type");
  if (type) {
    const key = type.type === "string" ? typed[type.value] : undefined;
    if (!key || !value.has(key)) return;
    for (const other of Object.values(typed)) if (other !== key) value.delete(other);
  }
  const kind = textKind(value), content = value.get(kind);
  if (kind === "empty" || !content) return;
  if (kind === "score") {
    if (content.type !== "compound" || content.value.get("name")?.type !== "string" || content.value.get("objective")?.type !== "string") return;
  } else if (kind !== "object" && content.type !== "string") return;
  if (kind === "nbt" && !["entity", "block", "storage"].some(source => value.get(source)?.type === "string")) return;
  for (const flag of flags) {
    const set = value.get(flag);
    if (!set) continue;
    if (json ? set.type !== "byte" : !isNumber(set)) return;
    value.set(flag, nbt.byte(Number(set.value) ? 1 : 0));
  }
  const color = value.get("color");
  if (color) {
    if (color.type !== "string") return;
    const hex = /^#([\da-f]{1,6})$/i.exec(color.value)?.[1];
    if (hex) value.set("color", nbt.string("#" + hex.padStart(6, "0")));
    else if (!colors.has(color.value)) return;
  }
  const extra = value.get("extra");
  if (extra) {
    const children = decodeList(extra, part => decode(part, json));
    if (!children?.length) return;
    value.set("extra", componentList(children));
  }
  const args = kind === "translate" ? value.get("with") : undefined;
  if (args) {
    const parts = decodeList(args, part => isNumber(part) ? part : decode(part, json));
    if (!parts) return;
    if (parts.length) value.set("with", componentList(parts));
  }
  return {type: "compound", value};
}

function decode(tag: NbtTag, json: boolean): NbtTag | undefined {
  if (tag.type === "string") return tag;
  if (tag.type === "compound") return decodeCompound(tag, json);
  const parts = decodeList(tag, part => decode(part, json));
  return parts?.length ? normalizeComponent(componentList(parts)) : undefined;
}

/** `json`: Java up to 1.21.4, which reads the value's text as JSON instead of decoding the value. */
export function interpretNbt(tag: NbtTag, json: boolean): NbtTag | undefined {
  const value = json ? lenientJson(compactText(tag, true)) : tag;
  return value && decode(value, json);
}
