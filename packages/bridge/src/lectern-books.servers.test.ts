import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { JavaServer } from "./java.ts";
import { LECTERN_BOOKS, lecternState, REPLACED_BOOKS, type LecternRecord } from "./lectern-books/cases.ts";
import { isEarlier } from "./text-values/cases.ts";

/**
 * Which books `setblock` puts into a lectern in each Java release since item components (#749). JE2BE_RECORD=1 asks every
 * release, one server each. Otherwise only the first one and both sides of the change of the text format are asked again.
 */
const file = join(import.meta.dirname, "lectern-books/java.json");
const all = javaGrammarSources().filter(({ version }) => !isEarlier(version, "1.20.5"));
const recorded = (): LecternRecord => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; } };

it.each(process.env.JE2BE_RECORD ? all.map(({ version }) => version) : ["1.20.5", "1.21.4", "1.21.5"])("records the lectern books Java %s places", async version => {
  const grammar = await setupJavaGrammar(all.find(source => source.version === version)!);
  const server = await JavaServer.start({ runtime: { java: grammar.java, serverDirectory: grammar.serverDirectory }, forceload: [0, 0, 15, 15] });
  const results: Record<string, string> = {};
  try {
    const place = async (pos: string, name: string) => (await server.exec(`setblock ${pos} ${lecternState}${LECTERN_BOOKS[name]}`)).trim();
    const read = async (pos: string) => (await server.exec(`data get block ${pos}`)).replace(/^.*?block data: /, "").replace(/, (x|y|z): -?\d+|(x|y|z): -?\d+, |, id: "minecraft:lectern"|id: "minecraft:lectern", |, keepPacked: 0b/g, "").trim();
    for (const [index, name] of Object.keys(LECTERN_BOOKS).entries()) {
      const pos = `${index % 16} -50 ${Math.floor(index / 16)}`, placed = await place(pos, name);
      results[name] = placed.startsWith("Changed the block") ? await read(pos) : placed;
    }
    for (const [index, [name, first, second]] of REPLACED_BOOKS.entries()) {
      const pos = `${index} -50 8`;
      await place(pos, first);
      results[name] = `${(await place(pos, second)).replace(/ at .*/, "")}: ${await read(pos)}`;
    }
  } finally {
    await server.stop();
  }
  if (process.env.JE2BE_RECORD) {
    const next = { ...recorded(), [version]: results };
    writeFileSync(file, JSON.stringify(Object.fromEntries(all.flatMap(({ version }) => next[version] ? [[version, next[version]]] : [])), null, 1) + "\n");
  }
  expect(results).toEqual(recorded()[version]);
});
