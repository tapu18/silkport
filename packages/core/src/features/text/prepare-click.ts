// Conversion only: the parser and rewriter must never enter the game bundle.
import { compileModifier, entityConditionRejection, entityStorePathRejection } from "../../runtime/execute-steps.ts";
import { executorKinds, followExecutor } from "../../runtime/executor-kinds.ts";
import { noAiRejection } from "../entity_nbt/fields.ts";
import { entitySelectorNbtRejection } from "../entity_nbt/selector.ts";
import type { ExecutionHost } from "../../runtime/context.ts";
import { evaluatesInRuntime } from "../../runtime/command.ts";
import { runtimeCommandRejection } from "../../runtime/runtime-command.ts";
import { normalizeCommandIR } from "../../command/normalize-command.ts";
import { toCommandIR, type CommandIR } from "../../command/parser.ts";
import { rewriteNativeCommand, type RewriteContext } from "../../command/rewrite.ts";
import { irTextFormat, serializeCommandIR } from "../../command/ir-codec.ts";
import type { TextFormat } from "../../command/arguments.ts";
import { readMacroSample } from "../../runtime/macro-capability.ts";
import type { NbtTag } from "../../nbt/nbt.ts";
import { clickAction, clickParts, type ClickChoice } from "./click.ts";
import { clickCommandIR } from "./click-command.ts";
import { profileText } from "./components.ts";
import { lenientJson } from "./lenient-json.ts";
import { clickChat, nbtTextRuntime } from "./nbt-text.ts";

// #415 measured these Java operator commands; other permission mappings remain unsupported.
const operatorClickCommands = new Set(["function", "setblock", "execute"]);
const unavailable = () => ({success: false, error: "conversion host"} as const);
const conversionHost: ExecutionHost = {
  entities: () => [], relatedEntities: () => [], readBlock: () => undefined,
  writeEntityTransform: unavailable, blockNbtStore: unavailable, readBlockNbt: () => undefined, editBlockNbt: unavailable, matchBlock: () => undefined,
};
function contextProblem(ir: CommandIR, ctx: RewriteContext): string | undefined {
  const selector = entitySelectorNbtRejection(ir);
  if (selector) return selector;
  for (const step of ir.context) {
    // Block predicates need additional native delegates; a click choice carries only its terminal delegate.
    if ((["if", "unless"].includes(step.kind) && ["block", "blocks"].includes(step.nodes[0]?.name ?? ""))
      || !compileModifier(step, conversionHost, ctx.parser.options.textFormat)) return `execute ${step.kind} ${step.nodes[0]?.name ?? ""}`;
    const reason = entityConditionRejection(step) ?? entityStorePathRejection(step);
    if (reason) return reason;
  }
}


export type CompiledClickCommand =
  | {name: string; ir: CommandIR; command: string; native?: string; nested: string[]}
  | {issues: string[]};

/** Compile one fixed click command. Only converter-validated IR and its terminal native delegate reach the host. */
export function compileClickCommand(source: string, ctx: RewriteContext, depth: number, allowed: (name: string) => boolean): CompiledClickCommand {
  const version = ctx.sourceVersion ?? ctx.parser.options.version!;
  const command = source.replace(/^\//, "");
  const parsed = ctx.parser.parse(command);
  const normalized = parsed.ok ? normalizeCommandIR(toCommandIR(command, parsed.nodes), version, ctx.blockDefaults) : undefined;
  const name = command.split(/\s/)[0]!;
  if (!normalized?.ok || !allowed(name)) return {issues: [`クリック命令の構文・権限を再現できない: ${source}`]};
  const problem = contextProblem(normalized.ir, ctx);
  if (problem) return {issues: [`クリック命令の文脈を再現できない: ${source} (${problem})`]};
  // The player who clicks runs the command.
  if (followExecutor(normalized.ir, executorKinds.player).noAi.length) return {issues: [`クリック命令を変換できない: ${source} (${noAiRejection})`]};
  const nested = prepareClickText(normalized.ir, ctx, depth + 1);
  const rewritten = rewriteNativeCommand(command, ctx);
  // Runtime commands (including function/trigger) need no native delegate.
  const native = rewritten.status === "rewritten" || rewritten.status === "unchanged" ? rewritten.command : undefined;
  let terminal = normalized.ir;
  while (terminal.command?.name === "return" && terminal.command.run) terminal = terminal.command.run;
  // The runtime fails these instead of delegating them (#771).
  const owned = runtimeCommandRejection(terminal);
  if (owned) return {issues: [...nested, `クリック命令を変換できない: ${source} (${owned})`]};
  if (!evaluatesInRuntime(normalized.ir) && native === undefined) return {issues: [...nested, `クリック命令を変換できない: ${source}`]};
  return {name, ir: normalized.ir, nested, command: serializeCommandIR({grammarVersion: version, textFormat: ctx.parser.options.textFormat, ir: normalized.ir}), ...(native !== undefined ? {native} : {})};
}

const noChat = "クリック本文を rawtext に変換できない";
const dynamicLabel = "動的なクリックラベルはフォームに再現できない";
const actionIssue = (action: string | undefined, hint: string | undefined) =>
  `クリック ${action ?? "不明"} は再現できない${hint ? `（チャットに文字で表示する）: ${hint}` : ""}`;

function compileChoice(source: string | undefined, label: string, ctx: RewriteContext, depth: number): {choice?: ClickChoice; issues: string[]} {
  if (!source || depth >= 4) return {issues: ["クリック命令が空、または入れ子が深すぎる"]};
  const compiled = compileClickCommand(source, ctx, depth, name => name === "trigger" || operatorClickCommands.has(name));
  if ("issues" in compiled) return {issues: compiled.issues};
  const {name, command, native, nested} = compiled;
  return {issues: nested, choice: {label, permission: name === "trigger" ? "trigger" : "operator", command, ...(native !== undefined ? {native} : {})}};
}

/** Values tried in the holes of a text. A command counts as supported when one of them makes it readable. */
const fills = ["1", "x", "{}", "@s", "true", "0 0 0"];

/**
 * The clicks of a macro tellraw whose text a value fills (#1116). Commands without a hole are compiled here. The runtime
 * builds the others from the filled text, which it can do for `function` and `trigger` only; the rest is reported.
 */
export function prepareMacroClickText(ir: CommandIR, ctx: RewriteContext): string[] {
  let {command} = ir;
  while (command?.run) command = command.run.command;
  const node = command?.name === "tellraw" ? command.nodes.find(n => n.value?.kind === "text") : undefined;
  const argument = ir.macro?.arguments.find(({start}) => start === node?.start);
  if (!argument || node?.value?.kind !== "text") return [];
  const readings = fills.flatMap(fill => {
    const read = readMacroSample(argument, fill, ir.macro!);
    return read?.kind === "text" ? [{text: read.value, parts: clickParts(read.value)}] : [];
  });
  const first = readings[0]?.parts;
  if (!first?.length) return [];
  const issues: string[] = [], choices = new Map<string, ClickChoice>();
  first.forEach(({label, dynamic, event}, index) => {
    if (!label && dynamic) { issues.push(dynamicLabel); return; }
    const actions = readings.flatMap(({parts}) => parts.length === first.length ? [clickAction(parts[index]!.event)] : []);
    const commands = new Set(actions.map(({command}) => command)), fixed = actions.length > 1 && commands.size === 1;
    const source = actions[0]!.command;
    if (event.type !== "compound") issues.push("クリックイベントは compound が必要");
    else if (actions.some(({action}) => action !== "run_command")) issues.push(actionIssue(actions[0]!.action, fixed ? actions[0]!.hint : undefined));
    else if (fixed) {
      const compiled = compileChoice(source, label ?? "", ctx, 0);
      issues.push(...compiled.issues);
      if (compiled.choice) choices.set(source!, compiled.choice);
    } else if (!buildable(commands, ctx.parser.options.textFormat)) issues.push(filledCommand);
  });
  // Texts with nbt components are judged with the line (`nbtTextRuntime`).
  if (readings.every(({text}) => !profileText(text).kinds.has("nbt") && "reason" in clickChat(text, []))) issues.push(noChat);
  node.value.clicks = {filled: true, choices: [...choices.values()]};
  return [...new Set(issues)];
}
const filledCommand = "マクロの値が入るクリック命令は、function（引数は compound）と trigger だけ再現できる";

/** Whether the runtime can build the command for some value, and no value picks another command. */
const buildable = (commands: Iterable<string | undefined>, format: TextFormat): boolean => {
  const all = [...commands];
  return new Set(all.map(command => command?.split(" ")[0])).size === 1 && all.some(command => command !== undefined && clickCommandIR(command, format));
};

/** Every click event in a stored value, also in texts stored as JSON strings. */
function storedEvents(tag: NbtTag): NbtTag[] {
  if (tag.type === "string") {
    const json = /^\s*[[{].*click_?event/is.test(tag.value) ? lenientJson(tag.value) : undefined;
    return json && json.type !== "string" ? storedEvents(json) : [];
  }
  if (tag.type === "list") return tag.value.flatMap(storedEvents);
  if (tag.type !== "compound") return [];
  return [...tag.value].flatMap(([key, value]) => key === "click_event" || key === "clickEvent" ? [value] : storedEvents(value));
}

/**
 * Why a click in a text that `data` writes to storage gives no choice when a later line shows it with `interpret` or
 * through a macro (#1116). That line does not know its clicks at conversion, so only commands the runtime builds work.
 */
export function storedClickProblems(ir: CommandIR): string[] {
  let {command} = ir;
  while (command?.run) command = command.run.command;
  if (command?.name !== "data" || !command.nodes.some(node => node.kind === "literal" && node.name === "storage")) return [];
  const format = ir.macro?.textFormat ?? irTextFormat(ir), problems = new Set<string>();
  for (const node of command.nodes) {
    if (node.value?.kind !== "nbt") continue;
    const argument = ir.macro?.arguments.find(({start}) => start === node.start);
    const readings = argument ? fills.flatMap(fill => {
      const read = readMacroSample(argument, fill, ir.macro!);
      return read?.kind === "nbt" ? [storedEvents(read.value)] : [];
    }) : [storedEvents(node.value.value)];
    readings[0]?.forEach((_, index) => {
      const actions = readings.flatMap(events => events.length === readings[0]!.length ? [clickAction(events[index]!)] : []);
      const other = actions.find(({action}) => action !== "run_command");
      if (other) problems.add(`storage に保存する文のクリック ${other.action ?? "不明"} は、後で表示しても再現できない`);
      else if (!buildable(new Set(actions.map(({command}) => command)), format)) {
        problems.add("storage に保存する文のクリック命令は、function（引数は compound）と trigger だけ、後で表示したときに選択肢になる");
      }
    });
  }
  return [...problems];
}

export function prepareClickText(ir: CommandIR, ctx: RewriteContext, depth = 0): string[] {
  if (ir.command?.run) return prepareClickText(ir.command.run, ctx, depth);
  if (ir.command?.name !== "tellraw") return [];
  const value = ir.command.nodes.find(n => n.value?.kind === "text")?.value;
  if (value?.kind !== "text" || !profileText(value.value).styles.has("click")) return [];
  const issues: string[] = [], choices: ClickChoice[] = [], hints = new Set<string>();
  for (const {event, label, dynamic} of clickParts(value.value)) {
    if (event.type !== "compound") { issues.push("クリックイベントは compound が必要"); continue; }
    if (!label) { if (dynamic) issues.push(dynamicLabel); continue; }
    const {action, command: source, hint} = clickAction(event);
    if (action !== "run_command") {
      if (hint) hints.add(hint);
      issues.push(actionIssue(action, hint));
    } else {
      const compiled = compileChoice(source, label, ctx, depth);
      issues.push(...compiled.issues);
      if (compiled.choice) choices.push(compiled.choice);
    }
  }
  if (profileText(value.value).kinds.has("nbt")) {
    value.clicks = {choices, ...(hints.size && {hints: [...hints]})};
    const result = nbtTextRuntime.assess({status: "parsed", ir});
    if (result.status !== "runtime") {
      delete value.clicks;
      issues.push(`クリック本文を rawtext に変換できない（${result.reason}）`);
    }
  } else {
    const chat = clickChat(value.value, [...hints], ctx.packTexts);
    if ("chat" in chat) value.clicks = {...chat, choices};
    else issues.push(noChat);
  }
  return [...new Set(issues)];
}
