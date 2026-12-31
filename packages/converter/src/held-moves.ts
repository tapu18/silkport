// Command blocks that BE runs and that may move a mob with `NoAI` which the runtime puts back every tick (#1306). The runtime
// follows its own `tp`; one of a command block it takes for the mob's own step, unless the mob goes farther than 1 block.
import { isHeldType, javaEntityType, noAiTypes, selfTypeAfter, targetEntityType, type CommandIR, type RuntimeState } from "@je2be/core";
import type { TaggedEntity } from "./stoppable-tags.ts";

/** Whether the command is a `tp` whose target may be of a type that the runtime holds in place. */
export function movesHeldMob({ context, command }: CommandIR): boolean {
  if (command?.name !== "tp" && command?.name !== "teleport") return false;
  let self: string | undefined;
  for (const step of context) self = selfTypeAfter(step, self);
  const targets = command.nodes.find(node => node.kind === "argument" && node.name === "targets");
  const type = targets ? targetEntityType(targets.value, self) : self;
  return type === undefined || isHeldType(type);
}

const named = (test: (type: string) => boolean) => new RegExp(`\\b(?:${[...noAiTypes].filter(test).map(id => id.slice("minecraft:".length)).join("|")})\\b`);
const held = named(isHeldType), walks = named(type => !isHeldType(type));
/** A line that sets or copies the flag, unless it only names types that the runtime does not hold. */
const mayHold = (line: string): boolean => line.includes("NoAI") && (held.test(line) || !walks.test(line));

/** Whether the world may have such a mob with `NoAI`. */
export function worldHoldsMobs(functions: RuntimeState, commands: readonly string[], saved: () => Iterable<TaggedEntity> = () => []): boolean {
  if (commands.some(mayHold)) return true;
  for (const _ of functions.functions.search(mayHold)) return true;
  for (const { type, initialState } of saved()) if (initialState?.noAi && isHeldType(javaEntityType(type))) return true;
  return false;
}

/** The warning of such a command that BE keeps. */
export const movedHeldMob = "NoAI で止めたモブを 1 ブロック以内だけ動かす tp は、ランタイムが元の位置に戻す場合がある";
export const heldMobChain = "NoAI で止めたモブを動かし得る tp があり、動いた先で止めるため、チェーン全体をランタイムで実行する";
