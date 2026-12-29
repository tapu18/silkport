import { expect, it } from "vitest";
import { expandMacro } from "./macro-arguments.ts";
import { compileMacroTemplate } from "./macro-template.ts";
import { CommandParser, type CommandTreeNode } from "./parser.ts";
import { functionHostProfile } from "../runtime/host-profile.ts";
import { macroLineRejection } from "../runtime/macro-capability.ts";
import { parseSnbt } from "./snbt.ts";
import type { NbtCompound } from "../nbt/nbt.ts";

// What each release takes is compared with the record of Java in packages/bridge/src/text-values.data.test.ts.
const tree: CommandTreeNode = { type: "root", children: {
  tellraw: { type: "literal", children: { targets: { type: "argument", parser: "minecraft:entity", children: { message: { type: "argument", parser: "minecraft:component", executable: true } } } } },
} };
const parser = new CommandParser(tree, { textFormat: "snbt", version: "26.3" });

it("reports a text that Java rejects as a syntax error at the text (#430)", () => {
  expect(parser.parse('tellraw @a {text:"a",color:"red"}').ok).toBe(true);
  expect(parser.parse('tellraw @a {text:"a",color:"reset"}')).toEqual({ ok: false, error: { message: "Java が受け付けないテキスト: 色 'reset' がない", position: 11, parser: "minecraft:component" } });
  expect(parser.parse("tellraw @a 12").ok).toBe(false);
});

it("takes what some release may take when the release of a JSON text is unknown", () => {
  const unknown = new CommandParser(tree, { textFormat: "json" });
  expect(unknown.parse('tellraw @a {"text":"a","bold":1}').ok).toBe(true);
  expect(unknown.parse('tellraw @a {"text":"a","color":"reset"}').ok).toBe(false);
});

it("checks the text of a macro line when its values are known", () => {
  const template = compileMacroTemplate(parser, '$tellraw @a {text:"a",color:"$(color)"}', "26.3");
  if (!template.ok) throw new Error(template.reason);
  expect(macroLineRejection(template.ir, functionHostProfile, { blocks: { blocks: [], defaults: {} } })).toBeUndefined();
  const expand = (color: string) => expandMacro(template.ir, parseSnbt(`{color:"${color}"}`) as NbtCompound);
  expect(expand("red").ok).toBe(true);
  expect(expand("reset")).toMatchObject({ ok: false, reason: expect.stringContaining("色 'reset' がない") });
});
