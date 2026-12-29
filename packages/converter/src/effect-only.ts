// 粒子・音だけを出し、成否をほかが使わない行の判定（#1798、docs/proposals/report-impact.md の規則 1）。
import type { CommandIR } from "@je2be/core";

/** 失敗しても、見え方・聞こえ方のほかは変わらない命令。id は粒子か音の ID */
export interface EffectOnly { command: "particle" | "playsound" | "stopsound"; id?: string }

const COMMANDS: ReadonlySet<string> = new Set<EffectOnly["command"]>(["particle", "playsound", "stopsound"]);

/**
 * 行の中で成否が使われる形（`execute store`、`return run`）と、命令の前に状態を変え得る形（`execute summon`、`if function`）は
 * undefined。コマンドブロックの成否を読む条件付きブロックと比較器は、呼び出し側が `successReadBlocks` で除く（#135）。
 */
export function effectOnly({ context, command }: CommandIR): EffectOnly | undefined {
  if (!command || !COMMANDS.has(command.name)) return undefined;
  if (context.some(({ kind, nodes }) => kind === "store" || kind === "summon" || (kind === "if" || kind === "unless") && nodes[0]?.name === "function")) return undefined;
  const value = command.nodes.find(node => node.kind === "argument" && (node.name === "name" || node.name === "sound"))?.value;
  return { command: command.name as EffectOnly["command"], ...(value?.kind === "particle" || value?.kind === "resource" ? { id: value.id } : {}) };
}

/** 事前に解析できないマクロの行。命令が行頭にあれば、値によらず成否は使われない。 */
export function macroEffectOnly(text: string): EffectOnly | undefined {
  const match = /^\$(particle|playsound|stopsound)\s+(?:([a-z0-9_.-]+(?::[a-z0-9_./-]+)?)(?=[\s{]|$))?/.exec(text);
  if (!match) return undefined;
  // stopsound の最初の引数は対象のプレイヤーで、音の ID ではない。
  const id = match[1] === "stopsound" ? undefined : match[2];
  return { command: match[1] as EffectOnly["command"], ...(id === undefined ? {} : { id: id.includes(":") ? id : `minecraft:${id}` }) };
}
