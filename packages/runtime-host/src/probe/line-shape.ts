import type { CommandIR } from "@je2be/core/host";

// The form of a function line without any name of the map (#1833): "as @e[near] | if data entity @s | store entity → function (macro)".

type ParsedNode = NonNullable<CommandIR["command"]>["nodes"][number];

/** Subcommands worth telling apart. The other nodes are names, positions and values of the map. */
const words = new Set(["players", "objectives", "add", "remove", "set", "operation", "get", "reset", "modify", "merge", "append", "insert", "prepend", "from", "value", "entity", "storage", "block", "score", "run", "if", "unless"]);

function target(node: ParsedNode): string | undefined {
  if (node.value?.kind !== "selector") return;
  const {variable, arguments: args} = node.value.selector;
  return `@${variable}${args.some(({key}) => key === "distance" || key === "sort") ? "[near]" : ""}`;
}
const parts = (nodes: readonly ParsedNode[]): string[] => nodes.flatMap(node => target(node) ?? (node.kind === "literal" && words.has(node.name) ? [node.name] : []));

/** `macro`: whether the function has to be put together from arguments. */
export function lineShape(ir: CommandIR): string {
  const steps = ir.context.map(({kind, nodes}) => {
    // `store result score …`: what it writes matters, not how.
    const [first] = nodes, of = kind === "store" ? nodes.slice(1, 2).map(node => node.name) : [...(first?.kind === "literal" && !words.has(first.name) ? [first.name] : []), ...parts(nodes)];
    return [kind, ...of].join(" ");
  });
  const {command} = ir;
  const run = !command ? "" : command.name === "return" && command.run ? `return run ${lineShape(command.run)}`
    : command.name === "function" ? `function${command.nodes.length > 1 ? " (macro)" : ""}` : [command.name, ...parts(command.nodes)].join(" ");
  return [steps.join(" | "), run].filter(Boolean).join(" → ");
}
