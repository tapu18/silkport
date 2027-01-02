// Command blocks that BE runs and that clear every effect. Bedrock has no glow to clear, so the one that the runtime keeps would stay (#2204).
import { clearsAllEffects, type CommandIR, type RuntimeState } from "@je2be/core";

/** Whether the command clears every effect. */
export const clearsGlowing = ({ command }: CommandIR): boolean => clearsAllEffects(command);

const mayGlow = (line: string): boolean => line.includes("glowing") && line.includes("effect") && line.includes("give");

/** Whether the world may give the glowing effect with a command. The effect of a macro line can be any. */
export function worldGlows(functions: RuntimeState, commands: readonly string[]): boolean {
  if (commands.some(mayGlow)) return true;
  for (const _ of functions.functions.search(line => mayGlow(line) || line.includes('"macro"') && line.includes("effect") && line.includes("give"))) return true;
  return false;
}

/** The warning of such a command that BE keeps. */
export const keptGlowing = "effect clear が、ランタイムの持つ発光の効果を消さない";
export const glowingClearChain = "ランタイムの持つ発光の効果も消す effect clear があり、チェーン全体をランタイムで実行する";
