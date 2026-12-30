import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ARGUMENT_PARSERS, child, lecternPlacement, nbtToPlain, parseSnbt, StringReader, textFormatFor, type ParsedNode } from "@je2be/core";
import { javaGrammarSources } from "@je2be/converter";
import { LECTERN_BOOKS, lecternState, type LecternRecord } from "./lectern-books/cases.ts";
import { isEarlier } from "./text-values/cases.ts";

const recorded = JSON.parse(readFileSync(new URL("./lectern-books/java.json", import.meta.url), "utf8")) as LecternRecord;

/** Books that Java places and the converter reports instead. */
const REPORTED = ["no pages", "filtered page", "count 2", "count 0", "old Count", "unknown field", "generation 4", "page 9", "page -1"];
/** Up to 1.21.4 the strings are JSON, whose styles are not carried over. Later they are the text itself. */
const REPORTED_JSON = ["JSON translate", "JSON style", "broken JSON", "empty page", "raw SNBT pages"];

const plain = (value: unknown): string => Array.isArray(value) ? value.map(plain).join("")
  : typeof value === "object" && value ? plain((value as { text?: unknown }).text ?? "") + plain((value as { extra?: unknown }).extra ?? []) : String(value);

it("has a record of every release with item components", () => {
  expect(Object.keys(recorded)).toEqual(javaGrammarSources().map(({ version }) => version).filter(version => !isEarlier(version, "1.20.5")));
});

it.each(Object.keys(recorded))("reads the lectern books as Java %s places them (#749)", version => {
  const textFormat = textFormatFor(javaGrammarSources().find(source => source.version === version)!.dataVersion);
  const [position] = [{ value: ARGUMENT_PARSERS["minecraft:block_pos"]!(new StringReader("1 2 3"), undefined, { textFormat, version }) }] as ParsedNode[];
  const reported: string[] = [];
  for (const [name, data] of Object.entries(LECTERN_BOOKS)) {
    const saved = recorded[version]![name]!, java = saved.startsWith("{") ? parseSnbt(saved) : undefined;
    const content = child(child(child(java, "Book"), "components"), "minecraft:written_book_content"), pages = child(content, "pages");
    const block = { value: ARGUMENT_PARSERS["minecraft:block_state"]!(new StringReader(lecternState + data), undefined, { textFormat, version }) } as ParsedNode;
    // Java rejects the whole command: a mixed list or `\\n` before 1.21.5.
    if (!java) continue;
    const placed = lecternPlacement({ name: "setblock", nodes: [position!, block] }, textFormat)!;
    if ("reason" in placed) { if (content) reported.push(name); continue; }
    expect({ pages: placed.book.pages, page: placed.book.page }, name).toEqual({
      pages: pages?.type === "list" ? pages.value.map(page => { const raw = nbtToPlain(child(page, "raw")!); return plain(textFormat === "json" ? JSON.parse(String(raw)) : raw); }) : [],
      page: child(java, "Page")?.value,
    });
  }
  expect(reported.sort()).toEqual([...REPORTED, ...(textFormat === "json" ? REPORTED_JSON : [])].sort());
});
