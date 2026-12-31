import { expect, it, vi } from "vitest";
import { nbt, type NbtCompound, type NbtTag } from "../nbt/nbt.ts";
import { deserializeStorage, serializeStorage, storablePart, storageSteps } from "./ir-codec.ts";

/** The payload as it was made before #796: check, encode to a tree, stringify. */
function reference(value: unknown): string {
  if (!storageSteps.valid(value)) throw new Error("invalid storage");
  return JSON.stringify(storageSteps.encode(value));
}
const outcome = (run: () => string): string => { try { return run(); } catch (error) { return String(error); } };
const expectSame = (value: unknown) => expect(outcome(() => serializeStorage(value as NbtCompound))).toBe(outcome(() => reference(value)));

const strings = ["", "a", "minecraft:stone", 'quote " and \\ back', "\n\t\0\u007f\u2028", "日本語", "😀", "\ud800", "\udc00x", "__proto__", "toString"];
const numbers = [0, -0, 1, -128, 2147483647, 0.1, 1e21, 1e-7, 5e-324, 1.7976931348623157e308, -3.5];
const longs = [0n, -1n, 9007199254740993n, (1n << 63n) - 1n, -(1n << 63n)];
const scalars: NbtTag[] = [
  ...(["byte", "short", "int", "float", "double"] as const).flatMap(type => numbers.map((value): NbtTag => ({type, value}))),
  ...(["float", "double"] as const).flatMap(type => [Infinity, -Infinity, NaN].map((value): NbtTag => ({type, value}))),
  ...strings.map(nbt.string), ...longs.map(nbt.long),
  {type: "byteArray", value: new Int8Array()}, {type: "byteArray", value: Int8Array.of(-128, 0, 127)},
  {type: "intArray", value: new Int32Array()}, {type: "intArray", value: Int32Array.of(-2147483648, 7)},
  {type: "longArray", value: new BigInt64Array()}, {type: "longArray", value: BigInt64Array.from(longs)},
];

it("writes the same text as check, encode and stringify for every tag type and edge value (#796)", () => {
  const all = nbt.compound(new Map(scalars.map((tag, i) => [`k${i}`, tag])));
  expect(serializeStorage(all)).toBe(reference(all));
  expect(deserializeStorage(serializeStorage(all))).toEqual(all);
  // The usual shape takes the single walk, not the fallback.
  const encode = vi.spyOn(storageSteps, "encode");
  try { serializeStorage(all); expect(encode).not.toHaveBeenCalled(); } finally { encode.mockRestore(); }
  for (const key of strings) expectSame(nbt.compound(new Map([[key, nbt.int(1)]])));
  for (const tag of scalars) expectSame(nbt.compound({list: nbt.list(tag.type, [tag, tag])}));
  expectSame(nbt.compound({}));
  expectSame(nbt.compound({empty: nbt.list("end", []), typed: nbt.list("int", []), wrapped: nbt.list("compound", [nbt.compound({"": nbt.int(1)}), nbt.compound({})])}));
});

it("writes the same text for random trees (#796)", () => {
  let seed = 796;
  const random = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) % n);
  const tree = (depth: number): NbtTag => {
    const kind = depth ? random(4) : 0;
    if (kind === 1) { const items = Array.from({length: random(4)}, () => tree(depth - 1)); return nbt.list(items[0]?.type ?? "end", items); }
    if (kind > 1) return nbt.compound(new Map(Array.from({length: random(6)}, (_, i) => [strings[random(strings.length)]! + i, tree(depth - 1)])));
    return scalars[random(scalars.length)]!;
  };
  for (let i = 0; i < 500; i++) {
    const value = nbt.compound({a: tree(5), b: tree(5)});
    expect(serializeStorage(value)).toBe(reference(value));
  }
});

it("keeps the text or the error for values out of the usual shape (#796)", () => {
  const odd: unknown[] = [
    {value: 1, type: "int"}, {type: "list", value: [], elementType: "end"}, {value: new Map(), type: "compound"},
    {type: "int", value: NaN}, {type: "short", value: Infinity}, {type: "float", value: "Infinity"}, {type: "int", value: "1"}, {type: "int", value: 1n}, {type: "int"},
    {type: "int", value: 1, extra: 1}, {type: "int", elementType: "int", value: 1}, {type: "string", value: 1}, {type: "string", value: undefined},
    {type: "long", value: 1}, {type: "long", value: 1n << 63n}, {type: "long", value: -(1n << 63n) - 1n},
    {type: "byteArray", value: [1]}, {type: "intArray", value: new Int8Array(1)}, {type: "longArray", value: new Int32Array(1)},
    {type: "list", elementType: "other", value: []}, {type: "list", value: []}, {type: "list", elementType: "int", value: [undefined]},
    {type: "list", elementType: "int", value: Array(2)}, {type: "list", elementType: "int", value: {}},
    {type: "compound", value: {}}, {type: "compound", value: new Map([[1, nbt.int(1)]])}, {type: "other", value: 1}, {type: "end", value: 1},
    Object.assign(Object.create(null), {type: "int", value: 1}), Object.assign(Object.create({x: 1}), {type: "int", value: 1}),
    Object.defineProperty({type: "int", value: 1}, "hidden", {value: 1}), {type: "int", value: 1, [Symbol("origin")]: {}},
    null, undefined, 1, "int", [], new Map(),
  ];
  for (const tag of odd) {
    expectSame(tag);
    expectSame({type: "compound", value: new Map([["ok", nbt.int(1)], ["odd", tag]])});
    expectSame({type: "compound", value: new Map([["list", {type: "list", elementType: "compound", value: [tag]}]])});
  }
});

it("keeps infinities and NaN, and refuses the names it does not write (#1951)", () => {
  const value = nbt.compound({a: nbt.float(Infinity), b: nbt.double(-Infinity), c: nbt.list("double", [nbt.double(NaN), nbt.double(1)])});
  const text = serializeStorage(value);
  expect(text).toContain('["object",["type","float"],["value",["number","Infinity"]]]');
  expect(deserializeStorage(text)).toEqual(value);
  expect(() => deserializeStorage(text.replace('"Infinity"', '"infinity"'))).toThrow("invalid encoded value");
  expect(() => deserializeStorage(text.replace('"float"', '"int"'))).toThrow("invalid storage");
});

it("leaves out only the values that cannot be saved and names them (#1951)", () => {
  const long = {type: "long", value: 1n << 63n} as NbtTag, int = {type: "int", value: NaN} as NbtTag;
  const value = nbt.compound({ok: nbt.float(Infinity), long, "a b": nbt.compound({int, near: nbt.int(1)}), l: nbt.list("int", [nbt.int(1), int, nbt.int(3)])});
  const paths: string[] = [], part = storablePart(value, path => paths.push(path));
  expect(paths).toEqual(["long", '"a b".int', "l[1]"]);
  expect(deserializeStorage(serializeStorage(part))).toEqual(nbt.compound({ok: nbt.float(Infinity), "a b": nbt.compound({near: nbt.int(1)}), l: nbt.list("int", [nbt.int(1), nbt.int(3)])}));
  expect(value.value.has("long")).toBe(true);
  const sound = nbt.compound({a: nbt.int(1)});
  expect(storablePart(sound, path => paths.push(path))).toBe(sound);
  expect(paths).toHaveLength(3);
});
