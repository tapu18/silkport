import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ARGUMENT_PARSERS, StringReader, textFormatFor } from "@je2be/core";
import { javaGrammarSources } from "@je2be/converter";
import { isEarlier, textCommands, type TextRecord } from "./text-values/cases.ts";

const recorded = JSON.parse(readFileSync(new URL("./text-values/java.json", import.meta.url), "utf8")) as TextRecord;

/** Lines that the converter takes although Java rejects them, and why that is left. */
const TAKEN: [RegExp, string][] = [
  [/"hoverEvent":\{"action":"show_(item|entity)"/, "Bedrock has no hover, and its item or entity needs the registries"],
  [/"hover_event":\{"action":"show_item","id":"minecraft:(nope"|stick","components")/, "as above"],
  [/"hover_event":\{"action":"show_entity","id":"minecraft:nope"/, "as above"],
  [/"dialog":"minecraft:nope"/, "a dialog needs the registries"],
  [/type=nope/, "an entity type needs the registries"],
  [/'':/, "SNBT with an empty key, which is how the converter itself holds a mixed list"],
  [/properties:5/, "the properties of a profile are not read"],
];
/** The converter reads no JSON words in capitals, so the line is reported although Java takes it. */
const REPORTED = ['tellraw @a {"text":"a","bold":TRUE}'];

const reads = (line: string, version: string, textFormat: "json" | "snbt"): boolean => {
  const [, text, style] = /^tellraw @a (.*)$|^.* styled (.*)$/s.exec(line)!;
  const reader = new StringReader((text ?? style)!);
  try { ARGUMENT_PARSERS[text === undefined ? "minecraft:style" : "minecraft:component"]!(reader, undefined, { textFormat, version }); } catch { return false; }
  return !reader.canRead();
};

it("has a record of every release that reads texts strictly", () => {
  expect(Object.keys(recorded)).toEqual(javaGrammarSources().map(({ version }) => version).filter(version => !isEarlier(version, "1.20.3")));
});

it.each(Object.keys(recorded))("rejects the texts that Java %s rejects (#430)", version => {
  const { dataVersion } = javaGrammarSources().find(source => source.version === version)!;
  const lines = textCommands(version), java = new Set(recorded[version]);
  const rejected = lines.filter(line => !reads(line, version, textFormatFor(dataVersion)));
  expect(rejected.filter(line => !java.has(line))).toEqual(isEarlier(version, "1.21.5") ? REPORTED : []);
  expect(lines.filter(line => java.has(line) && !rejected.includes(line) && !TAKEN.some(([form]) => form.test(line)))).toEqual([]);
});
