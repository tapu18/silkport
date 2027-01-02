// What a line names that Java looks up when it reads the line. A function with a line that names something unknown is not loaded,
// and a macro line that comes to name one fails the call of its function (#2191, #2249,
// packages/bridge/src/unloaded-functions.servers.test.ts).
import { isEarlierJavaRelease } from "../command/java-release.ts";
import type { CommandIR, ParsedNode } from "../command/parser.ts";
import { readLootNeeds, type FileNeeds, type LootFileKind } from "../features/loot/needs.ts";
import { nbtToPlain } from "../java/world.ts";

/** What a Java version looks up besides the loot tables, item modifiers and predicates that a line names. */
export type ReferenceChecks = {
  /** What definitions written in the line name. */
  inline: boolean;
  /** Recipes, advancements and tags of effects, and whether the command has all that the loot table or item modifier uses. */
  all: boolean;
};
/** Undefined for versions that look nothing up: there only the command itself fails, or ignores what it lacks. */
export function referenceChecks(version: string): ReferenceChecks | undefined {
  if (isEarlierJavaRelease(version, "1.20.5")) return;
  return {inline: !isEarlierJavaRelease(version, "26.3"), all: !isEarlierJavaRelease(version, "26.4")};
}

export type ReferenceKind = LootFileKind | "recipe" | "advancement" | "tags/mob_effect";
export type LoadReference = {
  kind: ReferenceKind;
  /** The version compares what this uses with what the command has: only a position and `@s` (`loot … loot`, `item modify`). */
  limited?: true;
} & ({id: string; /** The name has a macro hole, so `id` stands for any value. */ filled?: true} | {inline: FileNeeds});

const lootParsers: Record<string, LootFileKind> = {
  "minecraft:loot_table": "loot_table", "minecraft:loot_modifier": "item_modifier", "minecraft:loot_predicate": "predicate",
};

/** What a line names, in the order of its parts. Selectors do not count: Java resolves their predicates and advancements when they run. */
export function loadReferences(ir: CommandIR, checks: ReferenceChecks): LoadReference[] {
  const found: LoadReference[] = [];
  const filled = (node: ParsedNode) => ir.macro?.arguments.some(({start}) => start === node.start) && {filled: true as const};
  const add = (kind: ReferenceKind, node: ParsedNode | undefined, limited = false) => {
    const value = node?.value, rest = checks.all && limited && {limited: true as const};
    if (value?.kind === "resource") found.push({kind, id: value.id, ...rest, ...filled(node!)});
    else if (value?.kind === "nbt" && checks.inline && !filled(node!)) found.push({kind, inline: readLootNeeds(nbtToPlain(value.value), kind as LootFileKind), ...rest});
  };
  for (let line: CommandIR | undefined = ir; line; line = line.command?.run) {
    const {command} = line;
    for (const nodes of [...line.context.map(step => step.nodes), command?.nodes ?? []]) for (const [index, node] of nodes.entries()) {
      const kind = node.kind === "argument" && node.parser !== undefined && Object.hasOwn(lootParsers, node.parser) ? lootParsers[node.parser] : undefined;
      if (kind) add(kind, node, kind === "item_modifier" || kind === "loot_table" && nodes[index - 1]?.name === "loot");
    }
    if (!checks.all || !command) continue;
    if (command.name === "recipe") add("recipe", command.nodes[2]);
    if (command.name === "advancement") add("advancement", command.nodes[3]);
    if (command.name === "effect") for (const node of command.nodes) if (node.value?.kind === "resource" && node.value.tag) add("tags/mob_effect", node);
  }
  return found;
}

/** What the runtime has to know to fail the calls that Java fails. */
export interface MacroReferences {
  /** The recipes that the macro lines of this world can name. Absent when no line can name one, or the game's own are not known. */
  recipes?: string[];
  /** Why each call of these functions fails: a macro line names, for all values, what Java does not find or cannot use. */
  functions?: Record<string, string>;
}
/** Why Java does not read a line of a macro with its values, as a check for `MacroExpansions`. */
export function macroReferenceCheck({recipes, functions = {}}: MacroReferences): (ir: CommandIR, id: string) => string | undefined {
  const known = recipes && new Set(recipes);
  return (ir, id) => {
    if (Object.hasOwn(functions, id)) return `invalid macro line: ${functions[id]}`;
    if (!known) return;
    let line = ir;
    while (line.command?.run) line = line.command.run;
    const recipe = line.command?.name === "recipe" ? line.command.nodes[2]?.value : undefined;
    return recipe?.kind === "resource" && !known.has(recipe.id) ? `invalid macro argument (recipe): unknown recipe ${recipe.id}` : undefined;
  };
}
