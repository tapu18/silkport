// What a line names that Java 26.4 and later look up when they read the line: a function with an unknown recipe, or with a loot
// table that needs what `loot` lacks, is not loaded, and a macro line that comes to name one fails the call of its function
// (#2191, packages/bridge/src/unloaded-functions.servers.test.ts).
import { isEarlierJavaRelease } from "../command/java-release.ts";
import type { CommandIR } from "../command/parser.ts";
import { lootCommandTable } from "../features/loot/command.ts";

/** Whether this Java version looks them up when it reads a line. Before, only the command itself fails, or ignores what it lacks. */
export const checksReferences = (version: string): boolean => !isEarlierJavaRelease(version, "26.4");

/** `filled`: the name has a macro hole, so `id` stands for any value. */
export type LoadReference = {kind: "recipe" | "loot"; id: string; filled?: true};
/** What the line's last command names. */
export function loadReference(ir: CommandIR): LoadReference | undefined {
  let line = ir;
  while (line.command?.run) line = line.command.run;
  const {command} = line;
  const found = (kind: LoadReference["kind"], id: string): LoadReference => {
    const node = command!.nodes.find(({value}) => value?.kind === "resource" && value.id === id);
    return {kind, id, ...(ir.macro?.arguments.some(({start}) => start === node?.start) && {filled: true as const})};
  };
  if (command?.name === "recipe") {
    const recipe = command.nodes[2]?.value;
    return recipe?.kind === "resource" ? found("recipe", recipe.id) : undefined;
  }
  const table = command?.name === "loot" ? lootCommandTable(line) : undefined;
  return table === undefined ? undefined : found("loot", table);
}

/** What the runtime has to know to check the lines of macros. */
export interface MacroReferences {
  /** The recipes that the macro lines of this world can name. Absent when no line can name one, or the game's own are not known. */
  recipes?: string[];
  /** The loot tables that `loot` cannot use. */
  lootTables?: string[];
}
/** Why Java does not read a line of a macro with its values, as a check for `MacroExpansions`. */
export function macroReferenceCheck({recipes, lootTables}: MacroReferences): (ir: CommandIR) => string | undefined {
  const known = recipes && new Set(recipes), refused = new Set(lootTables);
  return ir => {
    const named = loadReference(ir);
    if (named?.kind === "recipe" && known && !known.has(named.id)) return `invalid macro argument (recipe): unknown recipe ${named.id}`;
    if (named?.kind === "loot" && refused.has(named.id)) return `invalid macro argument (loot table): ${named.id} needs what the loot command lacks`;
    return;
  };
}
