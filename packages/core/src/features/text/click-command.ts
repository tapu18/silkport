// The choices of a text that is known only when it is shown (#1116): one a macro value fills, or one read from storage.
// The game has no command parser, so only the two commands whose form is fixed are built here.
import { ARGUMENT_PARSERS, type ArgumentValue, type TextFormat } from "../../command/arguments.ts";
import { deserializeCommandIR, serializeCommandIR } from "../../command/ir-codec.ts";
import type { CommandIR, ParsedNode } from "../../command/parser.ts";
import { CommandSyntaxError, StringReader } from "../../command/reader.ts";
import type { NbtTag } from "../../nbt/nbt.ts";
import { triggerInputIR } from "../score/trigger-input.ts";
import { clickAction, clickParts, type ClickChoice } from "./click.ts";

function functionIR(source: string, textFormat: TextFormat): CommandIR | undefined {
  const reader = new StringReader(source), nodes: ParsedNode[] = [];
  reader.cursor = "function ".length;
  const read = (name: string, parser: string): void => {
    const start = reader.cursor, value: ArgumentValue = ARGUMENT_PARSERS[parser]!(reader, undefined, {textFormat});
    nodes.push({kind: "argument", name, parser, start, end: reader.cursor, value});
  };
  try {
    read("name", "minecraft:function");
    if (reader.canRead()) {
      reader.expect(" ");
      read("arguments", "minecraft:nbt_compound_tag");
    }
  } catch (error) {
    if (error instanceof CommandSyntaxError) return;
    throw error;
  }
  return reader.canRead() ? undefined : {source, context: [], command: {name: "function", nodes}};
}

/** The IR that Java's parser produces for a clicked `function <id> [<compound>]` or `trigger`. Undefined for other commands and invalid values. */
export function clickCommandIR(command: string, textFormat: TextFormat): CommandIR | undefined {
  const source = command.replace(/^\//, "");
  if (source.startsWith("function ")) return functionIR(source, textFormat);
  const trigger = /^trigger (\S+)(?: (add|set) (-?\d+))?$/.exec(source);
  if (!trigger) return;
  const [, objective, operation, value] = trigger;
  const ir = operation ? triggerInputIR(objective!, operation as "add" | "set", Number(value)) : triggerInputIR(objective!);
  return "error" in ir ? undefined : ir;
}

const sourceOf = ({command}: ClickChoice): string | undefined => {
  const decoded = deserializeCommandIR(command);
  return decoded.ok ? decoded.document.ir.source : undefined;
};

/** The choices of a text as it is shown. `compiled` has the choices made at conversion. Clicks that BE cannot run are left out. */
export function shownClicks(text: NbtTag, textFormat: TextFormat, compiled: readonly ClickChoice[]): {choices: ClickChoice[]; hints: string[]} {
  const known = new Map(compiled.map(choice => [sourceOf(choice), choice]));
  const choices: ClickChoice[] = [], hints = new Set<string>();
  let last: string | undefined;
  for (const {event, label} of clickParts(text)) {
    if (!label) continue;
    const {action, command, hint} = clickAction(event);
    if (action !== "run_command") { if (hint) hints.add(hint); continue; }
    if (command === undefined) continue;
    // Java also makes the separator and the brackets after a value clickable. They repeat the choice before them.
    if (command === last && !/[\p{L}\p{N}]/u.test(label)) continue;
    last = command;
    const fixed = known.get(command.replace(/^\//, ""));
    if (fixed) { choices.push({...fixed, label}); continue; }
    const ir = clickCommandIR(command, textFormat);
    if (ir) choices.push({label, permission: ir.command!.name === "trigger" ? "trigger" : "operator", command: serializeCommandIR({grammarVersion: "click", textFormat, ir})});
  }
  return {choices, hints: [...hints]};
}
