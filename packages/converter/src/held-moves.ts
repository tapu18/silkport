// Command blocks that BE runs and that may move a mob with `NoAI` which the runtime puts back every tick (#1306). The runtime
// follows its own `tp`; one of a command block it takes for the mob's own step, unless the mob goes farther than 1 block.
// It also keeps the rotation of every mob that it stops (#1954), and takes a turn by a command block for the mob's own.
import { canStopType, isHeldType, javaEntityType, noAiTypes, selfTypeAfter, targetEntityType, type CommandIR, type RuntimeState } from "@je2be/core";
import type { TaggedEntity } from "./stoppable-tags.ts";

/** The mobs with `NoAI` that a command may change against the runtime: those `held` in place, or `stopped` ones of any type. */
export type MovedMobs = "held" | "stopped";

/** Whether the command is a `tp` whose target may be of a type that the runtime holds in place, or stops and the `tp` turns. */
export function movesStoppedMob({ context, command }: CommandIR): MovedMobs | undefined {
  if (command?.name !== "tp" && command?.name !== "teleport") return undefined;
  let self: string | undefined;
  for (const step of context) self = selfTypeAfter(step, self);
  const targets = command.nodes.find(node => node.kind === "argument" && node.name === "targets");
  const type = targets ? targetEntityType(targets.value, self) : self;
  const turns = command.nodes.some(({ kind, name }) => kind === "argument" && ["destination", "rotation", "facingLocation", "facingEntity"].includes(name));
  if (turns && (type === undefined || canStopType(type))) return "stopped";
  return type === undefined || isHeldType(type) ? "held" : undefined;
}

const named = (test: (type: string) => boolean) => new RegExp(`\\b(?:${[...noAiTypes].filter(test).map(id => id.slice("minecraft:".length)).join("|")})\\b`);
const held = named(isHeldType), walks = named(type => !isHeldType(type));
/** A line that sets or copies the flag, unless it only names types that the runtime does not hold. */
const mayHold = (line: string): boolean => line.includes("NoAI") && (held.test(line) || !walks.test(line));

/** Whether the world may have such a mob with `NoAI`. */
export function worldHasMobs(which: MovedMobs, functions: RuntimeState, commands: readonly string[], saved: () => Iterable<TaggedEntity> = () => []): boolean {
  const names = which === "held" ? mayHold : (line: string) => line.includes("NoAI");
  if (commands.some(names)) return true;
  for (const _ of functions.functions.search(names)) return true;
  for (const { type, initialState } of saved()) if (initialState?.noAi && (which === "stopped" || isHeldType(javaEntityType(type)))) return true;
  return false;
}

/** The warning of such a command that BE keeps. */
export const movedHeldMob = "NoAI で止めたモブを 1 ブロック以内だけ動かす tp と、その向きを変える tp は、ランタイムが元の位置や向きに戻す場合がある";
export const heldMobChain = "NoAI で止めたモブを動かすか向きを変え得る tp があり、その位置と向きで止めるため、チェーン全体をランタイムで実行する";
