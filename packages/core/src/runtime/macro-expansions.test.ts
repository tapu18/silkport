import { expect, it } from "vitest";
import { compileMacroTemplate } from "../command/macro-template.ts";
import { CommandParser, type CommandTreeNode } from "../command/parser.ts";
import { nbt, type NbtTag } from "../nbt/nbt.ts";
import { FunctionTable } from "./function-table.ts";
import { MacroExpansions, type Expansion } from "./macro-expansions.ts";

const tree: CommandTreeNode = { type: "root", children: { say: { type: "literal", children: { message: { type: "argument", parser: "minecraft:message", executable: true } } } } };
const parser = new CommandParser(tree, { textFormat: "json" });
const template = (source: string) => { const result = compileMacroTemplate(parser, source, "26.3"); if (!result.ok) throw Error(result.reason); return result.ir; };

function setup(limit: number, doubt = 1e9) {
  const functions = new FunctionTable(), macros = new MacroExpansions(functions);
  macros.limit = limit;
  macros.doubt = doubt;
  functions.set("a:m", [template("$say $(x)"), template("$say $(x) again")]);
  functions.set("a:other", [template("$say other $(x)")]);
  const expand = (value: NbtTag, id = "a:m") => macros.expand(id, functions.get(id)!, undefined, nbt.compound({ x: value })) as Expansion;
  return { functions, macros, expand };
}

it("keeps a bounded number of lines whatever the arguments are, and does not lose what is used in the meantime", () => {
  const { macros, expand } = setup(20);
  const steady = expand(nbt.int(-1));
  for (let i = 0; i < 1000; i++) {
    expect(expand(nbt.int(i)).lines.map(({ source }) => source)).toEqual([`say ${i}`, `say ${i} again`]);
    if (i % 5 === 0) expect(expand(nbt.int(-1))).toBe(steady);
    expect(macros.lines).toBeLessThanOrEqual(40);
  }
  expect(macros.counts).toEqual({ made: 1001, reused: 200 });
});

it("does not keep long text, compounds, lists, or a function longer than a generation", () => {
  const { functions, macros, expand } = setup(20);
  for (const value of [nbt.string("x".repeat(300)), nbt.compound({ a: nbt.int(1) }), nbt.list("int", [nbt.int(1)])]) { expand(value); expand(value); }
  functions.set("a:long", Array.from({ length: 21 }, () => template("$say $(x)")));
  expand(nbt.int(1), "a:long"); expand(nbt.int(1), "a:long");
  expect([macros.counts, macros.lines]).toEqual([{ made: 8, reused: 0 }, 0]);
});

it("keeps the values of each function apart, and nothing after a function changes", () => {
  const { functions, macros, expand } = setup(20);
  expect(expand(nbt.int(1)).lines[0]!.source).toBe("say 1");
  expect(expand(nbt.int(1), "a:other").lines[0]!.source).toBe("say other 1");
  expect(macros.counts).toEqual({ made: 2, reused: 0 });
  expand(nbt.int(1), "a:other");
  expect(macros.counts.reused).toBe(1);
  functions.set("a:other", [template("$say new $(x)")]);
  expect(expand(nbt.int(1), "a:other").lines[0]!.source).toBe("say new 1");
  expand(nbt.int(1));
  expect([macros.counts, macros.lines]).toEqual([{ made: 4, reused: 1 }, 3]);
});

it("reports a missing or misfit argument every time, and passes a function without macro lines", () => {
  const { functions, macros } = setup(20), stored = functions.get("a:m")!;
  for (let i = 0; i < 2; i++) {
    expect(macros.expand("a:m", stored, undefined, undefined)).toEqual({ error: "missing macro argument 'x' (line 1)" });
    expect(macros.expand("a:m", stored, undefined, nbt.compound({ y: nbt.int(1) }))).toEqual({ error: "missing macro argument 'x' (line 1)" });
  }
  functions.set("a:plain", []);
  expect(macros.expand("a:plain", functions.get("a:plain")!, undefined, nbt.compound({ x: nbt.int(1) }))).toBeNull();
  expect(macros.counts).toEqual({ made: 0, reused: 0 });
});

it("only notes the values of a function that mostly gets new ones, until they come back", () => {
  const { macros, expand } = setup(100, 4);
  for (let i = 0; i < 4; i++) expect(expand(nbt.int(i)).kept).toBe(true);
  for (let i = 4; i < 10; i++) expect(expand(nbt.int(i)).kept).toBe(false);
  expect(macros.lines).toBe(4 * 2 + 6);
  // Another function is not doubted with it.
  expect(expand(nbt.int(1), "a:other").kept).toBe(true);
  const again = expand(nbt.int(7));
  expect([again.kept, expand(nbt.int(7)), macros.lines]).toEqual([true, again, 4 * 2 + 5 + 1 + 2]);
  // The value that came back makes up for one new value.
  expect([expand(nbt.int(20)).kept, expand(nbt.int(21)).kept]).toEqual([true, false]);
  for (let i = 100; i < 1100; i++) { expand(nbt.int(i)); expect(macros.lines).toBeLessThanOrEqual(200); }
});

it("makes an expansion again when the lines of its function were decoded again (#1987)", () => {
  const { functions, macros, expand } = setup(20);
  const lines = functions.get("a:m")!, first = expand(nbt.int(1)), again = [...lines], args = nbt.compound({ x: nbt.int(1) });
  expect(macros.expand("a:m", lines, undefined, args)).toBe(first);
  const made = macros.expand("a:m", again, undefined, args) as Expansion;
  expect(made.stored).toBe(again);
  expect(macros.expand("a:m", again, undefined, args)).toBe(made);
  // It took the place of the first.
  expect(macros.lines).toBe(2);
});
