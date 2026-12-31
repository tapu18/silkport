import type { TextFormat } from "./arguments.ts";
import type { NbtCompound, NbtTag } from "../nbt/nbt.ts";
import type { CommandIR, ParsedNode } from "./parser.ts";
import { isMacroKey, supportsMacroArgument } from "./macro-arguments.ts";

/** Version 1 stores a tagged JSON tree, including all non-JSON JavaScript values. */
export interface IrDocument { grammarVersion: string; textFormat: TextFormat; ir: CommandIR }
export type IrDecodeResult = { ok: true; document: IrDocument } | { ok: false; diagnostic: string };

// The existing document envelope carries the source grammar's text format.
const grammarVersions = new WeakMap<CommandIR, string>();
export const irGrammarVersion = (ir: CommandIR): string | undefined => grammarVersions.get(ir);
function setIrGrammarVersion(ir: CommandIR, version: string): void {
  grammarVersions.set(ir, version);
  if (ir.command?.run) setIrGrammarVersion(ir.command.run, version);
}

const textFormats = new WeakMap<CommandIR, TextFormat>();
export const irTextFormat = (ir: CommandIR): TextFormat => textFormats.get(ir) ?? ir.macro?.textFormat ?? "snbt";
export function setIrTextFormat(ir: CommandIR, format: TextFormat): void {
  textFormats.set(ir, format);
  if (ir.command?.run) setIrTextFormat(ir.command.run, format);
}

/** For a line that is not used any more. */
export function forgetLineText(ir: CommandIR): void {
  grammarVersions.delete(ir);
  textFormats.delete(ir);
}

/** The command of a line without its `execute` steps, still from the same grammar and with the line's source. */
export function terminalIR(ir: CommandIR): CommandIR {
  if (!ir.context.length) return ir;
  const terminal: CommandIR = {...ir, context: []}, format = textFormats.get(ir), version = grammarVersions.get(ir);
  if (format !== undefined) textFormats.set(terminal, format);
  if (version !== undefined) grammarVersions.set(terminal, version);
  return terminal;
}

/** Numbers that JSON has no literal for. Infinity and NaN are in the storage payload since #1951. */
const namedNumbers: ReadonlyMap<unknown, number> = new Map([["-0", -0], ["Infinity", Infinity], ["-Infinity", -Infinity], ["NaN", NaN]]);
const numberName = (v: number): string | undefined => Object.is(v, -0) ? "-0" : Number.isFinite(v) ? undefined : String(v);

type Wire = null | boolean | number | string | Wire[];
function encode(v: unknown): Wire {
  if (v === null || typeof v === "boolean" || typeof v === "string") return v;
  if (typeof v === "number") {
    const name = numberName(v);
    return name === undefined ? v : ["number", name];
  }
  if (typeof v === "bigint") { long(v.toString()); return ["bigint", v.toString()]; }
  if (Array.isArray(v)) return ["array", ...v.map(encode)];
  if (v instanceof Map) return ["map", ...Array.from(v, ([k, x]) => [encode(k), encode(x)])];
  if (v instanceof Int8Array) return ["int8", ...v];
  if (v instanceof Int32Array) return ["int32", ...v];
  if (v instanceof BigInt64Array) return ["int64", ...Array.from(v, x => x.toString())];
  if (typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype)
    return ["object", ...Object.entries(v).map(([k, x]) => [k, encode(x)])];
  throw new Error("unsupported value");
}
function fail(): never { throw new Error("invalid encoded value"); }
function integer(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}
function long(v: unknown): bigint {
  if (typeof v !== "string" || !/^(0|-?[1-9][0-9]*)$/.test(v)) return fail();
  const n = BigInt(v);
  if (n < -(1n << 63n) || n >= (1n << 63n)) return fail();
  return n;
}
function decode(v: unknown): unknown {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (!Array.isArray(v) || typeof v[0] !== "string") return fail();
  const [tag, ...values] = v;
  switch (tag) {
    case "number": if (values.length === 1) return namedNumbers.get(values[0]) ?? fail(); return fail();
    case "bigint": if (values.length === 1) return long(values[0]); return fail();
    case "array": return values.map(decode);
    case "int8": if (values.every(x => integer(x, -128, 127))) return Int8Array.from(values); return fail();
    case "int32": if (values.every(x => integer(x, -2147483648, 2147483647))) return Int32Array.from(values); return fail();
    case "int64": return BigInt64Array.from(values.map(long));
    case "object": case "map": {
      const entries: [string, unknown][] = [];
      const keys = new Set<string>();
      for (const pair of values) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || keys.has(pair[0])) return fail();
        keys.add(pair[0]); entries.push([pair[0], decode(pair[1])]);
      }
      return tag === "map" ? new Map(entries) : Object.fromEntries(entries);
    }
    default: return fail();
  }
}

// Structural schemas reject unknown variants and malformed values before handing IR to a runtime.
type Check = (v: unknown) => boolean;
const str: Check = v => typeof v === "string";
const num: Check = v => typeof v === "number" && Number.isFinite(v);
const bool: Check = v => typeof v === "boolean";
const arr = (c: Check): Check => v => Array.isArray(v) && v.every(c);
const one = (...cs: Check[]): Check => v => cs.some(c => c(v));
const lit = (...xs: string[]): Check => v => typeof v === "string" && xs.includes(v);
const obj = (required: Record<string, Check>, optional: Record<string, Check> = {}): Check => v => {
  if (!v || typeof v !== "object" || Object.getPrototypeOf(v) !== Object.prototype) return false;
  const o = v as Record<string, unknown>;
  return Object.entries(required).every(([k, c]) => Object.hasOwn(o, k) && c(o[k])) &&
    Object.entries(o).every(([k, x]) => Object.hasOwn(required, k) || (Object.hasOwn(optional, k) && optional[k]!(x)));
};
const record = (c: Check): Check => v => !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(c);
const tagNames = ["byte", "short", "int", "long", "float", "double", "byteArray", "string", "list", "compound", "intArray", "longArray"];
const nbtNumber = (type: string, value: Check) => obj({ type: lit(type), value });
const nbtShapes: ReadonlyMap<unknown, Check> = new Map<unknown, Check>([
  ...["byte", "short", "int"].map((type): [string, Check] => [type, nbtNumber(type, num)]),
  ...["float", "double"].map((type): [string, Check] => [type, nbtNumber(type, x => typeof x === "number")]),
  ["long", obj({ type: lit("long"), value: x => typeof x === "bigint" })],
  ["string", obj({ type: lit("string"), value: str })],
  ["byteArray", obj({ type: lit("byteArray"), value: x => x instanceof Int8Array })],
  ["intArray", obj({ type: lit("intArray"), value: x => x instanceof Int32Array })],
  ["longArray", obj({ type: lit("longArray"), value: x => x instanceof BigInt64Array })],
  ["list", obj({ type: lit("list"), elementType: lit("end", ...tagNames), value: x => arr(nbt)(x) })],
  ["compound", obj({ type: lit("compound"), value: x => {
    if (!(x instanceof Map)) return false;
    for (const [key, tag] of x) if (!str(key) || !nbt(tag)) return false;
    return true;
  } })],
]);
/** One shape per type, made once: storage and entity data go through this on every write (#1771). */
function nbt(v: unknown): boolean { return typeof v === "object" && v !== null && (nbtShapes.get((v as {type?: unknown}).type)?.(v) ?? false); }
const range = obj({}, { min: num, max: num });
const selectorValue: Check = one(
  obj({kind: lit("number"), value: num}), obj({kind: lit("range"), range}), obj({kind: lit("string"), value: str}),
  obj({kind: lit("resource"), id: str, tag: bool}), obj({kind: lit("nbt"), value: nbt}, {looseLists: bool}),
  obj({kind: lit("scores"), scores: record(range)}), obj({kind: lit("advancements"), advancements: record(one(bool, record(bool)))}),
);
const selector = obj({variable: str, arguments: arr(obj({key: str, negated: bool, value: selectorValue}))});
const blockState = {id: str, states: record(one(str, num, bool))};
const itemBlocks = record(arr(str));
const signClickLines = arr(obj({command: str}, {native: str, line: num}));
const signClicks = obj({id: str, front: signClickLines, back: signClickLines, yaw: num, center: v => Array.isArray(v) && v.length === 2 && v.every(num)});
const value = one(
  obj({kind: lit("bool"), value: bool}), obj({kind: lit("number"), value: num}),
  obj({kind: lit("long"), value: x => typeof x === "bigint" && x >= -(1n << 63n) && x < (1n << 63n)}),
  obj({kind: lit("string", "name", "word"), value: str}), obj({kind: lit("selector"), selector}),
  obj({kind: lit("coordinates"), coordinates: arr(obj({kind: lit("absolute", "relative", "local"), value: num}))}),
  obj({kind: lit("block"), id: str, tag: bool, states: record(str)}, {nbt, looseLists: bool, bedrockPredicate: obj(blockState, {except: blockState.states}), container: obj({...blockState, mode: lit("replace", "keep", "destroy")}, {bedrockBlocks: itemBlocks}), sign: obj({...blockState, mode: lit("replace", "keep", "destroy"), front: str, back: str, waxed: bool}, {data: nbt, clicks: signClicks})}),
  obj({kind: lit("item"), id: str, tag: bool, components: arr(obj({removed: bool, key: str}, {value: nbt, bedrockBlocks: arr(str)}))}),
  obj({kind: lit("itemPredicate"), id: str, tag: bool, alternatives: arr(arr(obj({key: str, negated: bool}, {op: lit("=", "~"), value: nbt, looseLists: bool})))}),
  obj({kind: lit("nbt"), value: nbt}, {bedrockBlocks: itemBlocks, fallingBlock: obj(blockState), fallingJava: obj({id: str}, {properties: record(str)})}),
  obj({kind: lit("nbtPath"), path: arr(one(obj({kind: lit("key"), key: str}, {legacyCount: bool}), obj({kind: lit("index"), index: num}), obj({kind: lit("all")}), obj({kind: lit("filter"), filter: nbt}, {compound: bool, looseLists: bool})))}, {copy: obj({to: lit("legacy", "modern"), at: lit("stack", "display", "root")})}),
  obj({kind: lit("text"), format: lit("json", "snbt"), value: nbt}, {nbtText: lit("compact"), clicks: obj({choices: arr(obj({label: str, command: str, permission: lit("operator", "trigger")}, {native: str}))}, {chat: str, hints: arr(str), filled: x => x === true})}), obj({kind: lit("resource"), id: str, tag: bool}),
  obj({kind: lit("particle"), id: str}, {options: nbt}), obj({kind: lit("range"), range}), obj({kind: lit("time"), ticks: num}),
);
const node = one(
  obj({kind: lit("literal"), name: str, start: num, end: num}, {jump: lit("execute", "root")}),
  obj({kind: lit("argument"), name: str, parser: str, start: num, end: num, value}, {jump: lit("execute", "root")}),
);
const bound = one(num, x => typeof x === "bigint");
const macroProperties = obj({}, {type: str, amount: str, min: bound, max: bound});
const macroArgument = obj({
  start: x => Number.isSafeInteger(x) && (x as number) >= 0,
  end: x => Number.isSafeInteger(x) && (x as number) > 0,
  parser: x => typeof x === "string" && supportsMacroArgument(x),
  parts: arr(one(str, obj({key: x => typeof x === "string" && isMacroKey(x)}))),
}, {
  properties: macroProperties, literals: arr(str),
  alternatives: arr(obj({parser: str, continues: bool}, {properties: macroProperties})),
});
const macro = obj({version: str, textFormat: lit("json", "snbt"), arguments: arr(macroArgument)});
const irCheck: Check = v => {
  if (!obj({source: str, context: arr(obj({kind: str, nodes: arr(node)}))}, {macro, command: obj({name: str, nodes: arr(node)}, {run: irCheck, legacyResult: v => v === true})})(v)) return false;
  const ir = v as CommandIR;
  if (!ir.macro) return true;
  const nodes: ParsedNode[] = [];
  for (let current: CommandIR | undefined = ir; current; current = current.command?.run) {
    for (const step of current.context) nodes.push(...step.nodes);
    if (current.command) nodes.push(...current.command.nodes);
  }
  let end = 0;
  return ir.macro.arguments.length > 0 && ir.macro.arguments.every(argument => {
    if (argument.start < end || argument.end <= argument.start || argument.end > ir.source.length ||
      !argument.parts.some(part => typeof part !== "string") ||
      !nodes.some(node => node.start === argument.start && node.end === argument.end && node.parser === argument.parser)) return false;
    end = argument.end;
    return true;
  });
};
const documentCheck = obj({grammarVersion: x => str(x) && x !== "", textFormat: lit("json", "snbt"), ir: irCheck});

export function serializeCommandIR(document: IrDocument): string {
  if (!documentCheck(document)) throw new Error("invalid IR document");
  return JSON.stringify({schemaVersion: 1, document: encode(document)});
}
export function deserializeCommandIR(json: string): IrDecodeResult {
  try {
    const envelope: unknown = JSON.parse(json);
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw new Error("invalid envelope");
    const o = envelope as Record<string, unknown>;
    if (o.schemaVersion !== 1) throw new Error(`unsupported IR schema version: ${String(o.schemaVersion)}`);
    if (Object.keys(o).length !== 2 || !Object.hasOwn(o, "document")) throw new Error("invalid envelope");
    const document = decode(o.document);
    if (!documentCheck(document)) throw new Error("invalid IR document");
    const irDocument = document as IrDocument;
    setIrTextFormat(irDocument.ir, irDocument.textFormat);
    setIrGrammarVersion(irDocument.ir, irDocument.grammarVersion);
    return {ok: true, document: irDocument};
  } catch (e) { return {ok: false, diagnostic: e instanceof Error ? e.message : "invalid IR"}; }
}

const elementTypes: ReadonlySet<unknown> = new Set(["end", ...tagNames]);
const irregular = Symbol("irregular");
/** Whether the tag is a plain object with exactly these keys in this order, which is what the encoded text lists. */
function hasShape(tag: object, isList: boolean): boolean {
  if (Object.getPrototypeOf(tag) !== Object.prototype) return false;
  let i = 0;
  for (const key in tag) {
    if (key !== (i === 0 ? "type" : isList && i === 1 ? "elementType" : "value")) return false;
    i++;
  }
  return i === (isList ? 3 : 2);
}
/**
 * The text of `JSON.stringify(encode(tag))`, made in one walk that also checks the tag (#796). Building the encoded tree
 * and checking it first took about four times as long in BDS. Throws `irregular` for anything but a well-formed tag
 * with its keys in the usual order.
 */
function tagText(tag: NbtTag): string {
  if (typeof tag !== "object" || tag === null || !hasShape(tag, tag.type === "list")) throw irregular;
  switch (tag.type) {
    case "byte": case "short": case "int": case "float": case "double": {
      const {value} = tag;
      if (typeof value !== "number") throw irregular;
      const name = numberName(value);
      if (name !== undefined && name !== "-0" && tag.type !== "float" && tag.type !== "double") throw irregular;
      return '["object",["type","' + tag.type + '"],["value",' + (name === undefined ? value : '["number","' + name + '"]') + "]]";
    }
    case "string":
      if (typeof tag.value !== "string") throw irregular;
      return '["object",["type","string"],["value",' + JSON.stringify(tag.value) + "]]";
    case "compound": {
      if (!(tag.value instanceof Map)) throw irregular;
      let text = '["object",["type","compound"],["value",["map"';
      for (const [key, value] of tag.value) {
        if (typeof key !== "string") throw irregular;
        text += ",[" + JSON.stringify(key) + "," + tagText(value) + "]";
      }
      return text + "]]]";
    }
    case "list": {
      if (!Array.isArray(tag.value) || !elementTypes.has(tag.elementType)) throw irregular;
      let text = '["object",["type","list"],["elementType","' + tag.elementType + '"],["value",["array"';
      for (const value of tag.value) text += "," + tagText(value);
      return text + "]]]";
    }
    case "long":
      if (typeof tag.value !== "bigint" || BigInt.asIntN(64, tag.value) !== tag.value) throw irregular;
      return '["object",["type","long"],["value",["bigint","' + tag.value + '"]]]';
    case "byteArray":
      if (!(tag.value instanceof Int8Array)) throw irregular;
      return '["object",["type","byteArray"],["value",["int8"' + (tag.value.length ? "," + tag.value.join(",") : "") + "]]]";
    case "intArray":
      if (!(tag.value instanceof Int32Array)) throw irregular;
      return '["object",["type","intArray"],["value",["int32"' + (tag.value.length ? "," + tag.value.join(",") : "") + "]]]";
    case "longArray":
      if (!(tag.value instanceof BigInt64Array)) throw irregular;
      return '["object",["type","longArray"],["value",["int64"' + (tag.value.length ? ',"' + tag.value.join('","') + '"' : "") + "]]]";
    default: throw irregular;
  }
}

/** The steps that define the storage payload: `JSON.stringify` of the encoded value, after the check. For tests and measurement (#796). */
export const storageSteps = {
  valid: (value: unknown): boolean => nbt(value),
  encode: (value: unknown): unknown => ({schemaVersion: 1, value: encode(value)}),
};
/** Versioned storage payload using the same tagged values as command IR. */
export function serializeStorage(value: NbtCompound): string {
  try { return '{"schemaVersion":1,"value":' + tagText(value) + "}"; } catch (error) { if (error !== irregular) throw error; }
  // The steps decide the text or the error for the rest, such as keys in another order.
  if (!nbt(value)) throw new Error("invalid storage");
  return JSON.stringify(storageSteps.encode(value));
}
/** Whether `serializeStorage` takes this value, looking only at the values inside a list or compound that is itself sound. */
const isStorable = (tag: NbtTag): boolean => { try { tagText(tag); return true; } catch { return nbt(tag) && !holdsWideLong(tag); } };
const holdsWideLong = (tag: NbtTag): boolean => tag.type === "long" ? BigInt.asIntN(64, tag.value) !== tag.value
  : tag.type === "list" ? tag.value.some(holdsWideLong) : tag.type === "compound" && [...tag.value.values()].some(holdsWideLong);
/**
 * The value without the parts that `serializeStorage` refuses, so that one of them does not keep the rest from being
 * saved (#1951). `dropped` hears of the path of each part. The value itself when nothing is wrong; it is never changed.
 */
export function storablePart(value: NbtCompound, dropped: (path: string) => void): NbtCompound {
  if (isStorable(value)) return value;
  const part = (tag: NbtTag, path: string): NbtTag | undefined => {
    if (tag?.type === "compound" && tag.value instanceof Map) {
      const kept = new Map<string, NbtTag>();
      for (const [key, child] of tag.value) {
        if (typeof key !== "string") { dropped(path); continue; }
        const at = path + (path && ".") + (/^[\w-]+$/.test(key) ? key : JSON.stringify(key)), value = part(child, at);
        if (value) kept.set(key, value);
      }
      return {type: "compound", value: kept};
    }
    if (tag?.type === "list" && Array.isArray(tag.value) && elementTypes.has(tag.elementType)) {
      const kept = tag.value.flatMap((child, i) => part(child, `${path}[${i}]`) ?? []);
      return {type: "list", elementType: tag.elementType, value: kept};
    }
    if (isStorable(tag)) return tag;
    dropped(path);
    return undefined;
  };
  return part(value, "") as NbtCompound;
}
export function deserializeStorage(json: string): NbtCompound {
  const envelope: unknown = JSON.parse(json);
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw new Error("invalid storage envelope");
  const o = envelope as Record<string, unknown>;
  if (o.schemaVersion !== 1 || Object.keys(o).length !== 2 || !Object.hasOwn(o, "value")) throw new Error("unsupported storage envelope");
  const value = decode(o.value);
  if (!nbt(value) || (value as {type: string}).type !== "compound") throw new Error("invalid storage");
  return value as NbtCompound;
}
