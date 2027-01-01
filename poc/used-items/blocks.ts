// The Bedrock side of the blocks and items of trials.ts, from the mappings (#2054).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { paths } from "@je2be/bridge";
import { MappingLookup, type MappingTables } from "@je2be/core";
import type { BedrockTrial } from "./bedrock-act.ts";
import type { Trial } from "./trials.ts";

export const short = (id: string) => id.replace("minecraft:", "");
export const report = (name: string) => JSON.parse(readFileSync(join(dirname(paths.commandsReport), name), "utf8"));
export const tables = JSON.parse(readFileSync(paths.mappings, "utf8")) as MappingTables;
const mappings = new MappingLookup(tables);

/** `id[state=value]` with the default states of Java for the rest. */
function bedrockBlock(text: string): BedrockTrial["block"] {
  const [, id, states = ""] = /^(\w+)(?:\[(.*)\])?$/.exec(text)!;
  const entry = report("blocks.json")[`minecraft:${id}`].states.find((state: {default?: boolean}) => state.default);
  const found = mappings.block(`minecraft:${id}`, {...entry.properties, ...Object.fromEntries(states.split(",").filter(Boolean).map(pair => pair.split("=")))});
  if (found.status !== "mapped") throw new Error(text + ": " + found.status);
  return found.target;
}
export function bedrockTrial(name: string, {block, items: _, ...rest}: Trial): BedrockTrial {
  return {name, ...rest, ...(block && {block: bedrockBlock(block)})};
}
