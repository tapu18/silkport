import type { CommandIR } from "../../command/parser.ts";

/**
 * Java's result of `fill` is the number of changed blocks, and of `clone` the number of copied ones; BE reports 1 for
 * any success. The runtime counts the blocks itself (#1085, #1016, #1102) in the forms that BE has.
 */
export function countsBlocks(command: NonNullable<CommandIR["command"]>): boolean {
  const modes = command.nodes.filter(node => node.kind === "literal").map(node => node.name);
  if (command.name === "clone") return !modes.some(mode => ["strict", "from", "to"].includes(mode));
  return command.name === "fill" && (modes.length === 0 || modes.length === 1 && modes[0] !== "strict");
}

/** Whether something can read the result of the line's terminal. Counting costs a block query. */
export const readsResult = (source: string): boolean => /\bstore result\b|\breturn run\b/.test(source);
