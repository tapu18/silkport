import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { checkJavaSyntax } from "./java-syntax.ts";
import { isEarlier, textCommands, type TextRecord } from "./text-values/cases.ts";

/**
 * Which text values each Java release takes (#430). JE2BE_RECORD=1 asks every release from 1.20.3, one server each. Otherwise
 * only the releases on both sides of the largest changes are asked again.
 */
const file = join(import.meta.dirname, "text-values/java.json");
const all = javaGrammarSources().filter(({ version }) => !isEarlier(version, "1.20.3"));
const recorded = (): TextRecord => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; } };

it.each(process.env.JE2BE_RECORD ? all.map(({ version }) => version) : ["1.20.4", "1.21.4", "1.21.5", all.at(-1)!.version])("records which texts Java %s takes", async version => {
  const grammar = await setupJavaGrammar(all.find(source => source.version === version)!);
  const commands = textCommands(version);
  const results = await checkJavaSyntax(commands, { runtime: { ...grammar, functionDirectory: grammar.source.functionDirectory } });
  const rejected = results.filter(({ ok }) => !ok).map(({ command }) => command);
  if (process.env.JE2BE_RECORD) {
    const next = { ...recorded(), [version]: rejected };
    writeFileSync(file, JSON.stringify(Object.fromEntries(all.flatMap(({ version }) => next[version] ? [[version, next[version]]] : [])), null, 1) + "\n");
  }
  expect(rejected).toEqual(recorded()[version]);
});
