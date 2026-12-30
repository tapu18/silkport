// Command blocks that BE runs and that may leave an armor stand with a small pitch (#603). The runtime learns the pitch from
// the stand after BE has turned it back by 10 degrees (runtime-host's pitch-decay.ts), when a smaller one reads as 0.
import { selfTypeAfter, targetEntityType, type CommandIR } from "@je2be/core";

const LOST = 10;
const stand = "minecraft:armor_stand";

/**
 * `always`: the pitch is a small number, or changes from what the stand has by a number, so the runtime has to run the command.
 * `some`: it depends on places or on another entity, and is seldom small. Undefined when the runtime learns every pitch.
 */
export function losesStandPitch({ context, command }: CommandIR): "always" | "some" | undefined {
  if (command?.name !== "tp" && command?.name !== "teleport") return undefined;
  const node = (name: string) => command.nodes.find(node => node.kind === "argument" && node.name === name);
  let self: string | undefined;
  for (const step of context) self = selfTypeAfter(step, self);
  const targets = node("targets"), type = targets ? targetEntityType(targets.value, self) : self;
  if (type !== undefined && type !== stand) return undefined;
  if (node("destination") || node("facingLocation") || node("facingEntity")) return "some";
  const rotation = node("rotation")?.value, pitch = rotation?.kind === "coordinates" ? rotation.coordinates[1] : undefined;
  if (!pitch) return undefined;
  if (pitch.kind === "absolute") return pitch.value !== 0 && Math.abs(pitch.value) <= LOST ? "always" : undefined;
  if (pitch.value !== 0) return "always";
  // `~` alone leaves the pitch of `at @s`, but gives that of another entity or place.
  const turn = context.findLast(({ kind }) => kind === "at" || kind === "rotated" || kind === "facing"), value = turn?.nodes[0]?.value;
  return !turn || turn.kind === "at" && value?.kind === "selector" && value.selector.variable === "s" ? undefined : "some";
}

/** The warning of such a command that BE keeps. */
export const lostStandPitch = "防具立てに付けるピッチをランタイムが読み取れない場合がある";
export const standPitchChain = "防具立てに 10 度以下のピッチを付け得る tp があり、その角度を保つため、チェーン全体をランタイムで実行する";
