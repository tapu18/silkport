// Command blocks that BE runs and that may move or turn a mob with `NoAI`, which the runtime puts back every tick (#1306, #2041)
// with its rotation (#1954). The runtime follows its own `tp`; one of a command block it takes for the mob's own step or
// turn, unless the mob goes farther than 1 block.
import { canStopType, selfTypeAfter, targetEntityType, type CommandIR, type RuntimeState } from "@je2be/core";
import type { TaggedEntity } from "./stoppable-tags.ts";

/** Whether the command is a `tp` whose target may be of a type that the runtime stops. */
export function movesStoppedMob({ context, command }: CommandIR): boolean {
  if (command?.name !== "tp" && command?.name !== "teleport") return false;
  let self: string | undefined;
  for (const step of context) self = selfTypeAfter(step, self);
  const targets = command.nodes.find(node => node.kind === "argument" && node.name === "targets");
  const type = targets ? targetEntityType(targets.value, self) : self;
  return type === undefined || canStopType(type);
}

const mayStop = (line: string): boolean => line.includes("NoAI");

/** Whether the world may have a mob with `NoAI`. */
export function worldStopsMobs(functions: RuntimeState, commands: readonly string[], saved: () => Iterable<TaggedEntity> = () => []): boolean {
  if (commands.some(mayStop)) return true;
  for (const _ of functions.functions.search(mayStop)) return true;
  for (const { initialState } of saved()) if (initialState?.noAi) return true;
  return false;
}

/** The warning of such a command that BE keeps. */
export const movedHeldMob = "NoAI で止めたモブを 1 ブロック以内だけ動かす tp と、その向きを変える tp は、ランタイムが元の位置や向きに戻す場合がある";
export const heldMobChain = "NoAI で止めたモブを動かすか向きを変え得る tp があり、その位置と向きで止めるため、チェーン全体をランタイムで実行する";
