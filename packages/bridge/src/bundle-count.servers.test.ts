// The saved form of the stacks in a bundle by Java version (#1762).
import { expect, it } from "vitest";
import { fixedJavaVersion, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { JavaServer } from "./java.ts";

/** `count` of a stack of one: written up to 1.21.11, left out from 26.1. The stacks of a container always have it. */
const VERSIONS: [version: string, one: boolean][] = [["1.20.5", true], ["1.21.4", true], ["1.21.11", true], ["26.1", false], ["26.3", false], [fixedJavaVersion, false]];
const chest = "block 2 -60 2";
const contents = `${chest} Items[0].components."minecraft:bundle_contents"`;

it.each(VERSIONS)("lists the count of a single item in a bundle of Java %s: %s", async (version, one) => {
  const source = await setupJavaGrammar(javaGrammarSources().find(source => source.version === version)!);
  const java = await JavaServer.start({ ...(source && { runtime: source }), forceload: [0, 0, 15, 15] });
  try {
    expect(await java.exec(`setblock 2 -60 2 chest{Items:[{Slot:0b,id:"minecraft:bundle",count:1,components:{"minecraft:bundle_contents":[{id:"minecraft:emerald",count:1},{id:"minecraft:apple",count:3}]}},{Slot:1b,id:"minecraft:bundle",count:1,components:{"minecraft:bundle_contents":[]}}]}`)).toMatch(/Changed the block/);
    const found = async (path: string) => !/Found no elements/.test(await java.exec(`data get ${path}`));
    expect(await found(`${contents}[0].id`)).toBe(true);
    expect(await found(`${contents}[0].count`)).toBe(one);
    expect(await java.exec(`data get ${contents}[1].count`)).toMatch(/: 3$/);
    expect(await found(`${chest} Items[0].count`)).toBe(true);
    // An empty bundle keeps no component, even one that a command writes.
    expect(await found(`${chest} Items[1].components`)).toBe(false);
  } finally { await java.stop(); }
});
