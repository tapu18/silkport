// The `extended` of a piston base (#1421). Bedrock keeps it in the block's piston component, not in a block state.
import type { Block } from "../../runtime/context.ts";

/**
 * The Java blocks of a piston. During a move Java shows its head or its base as a `moving_piston`, which no condition of
 * a Bedrock command can tell (#1473).
 */
export const isPistonBlock = (id: string): boolean => /^minecraft:(?:(?:sticky_|moving_)?piston|piston_head)$/.test(id);

/** `BlockPistonState` of the Script API. */
export type PistonState = "Expanded" | "Expanding" | "Retracted" | "Retracting";

/**
 * The Java blocks that a Bedrock piston base stands for, from those that differ only in `extended`. Java shows the base as
 * extended from the start of the push. The host reads a retracting one as a `moving_piston` before it asks here (#1473).
 */
export function pistonCandidates(candidates: readonly Block[], state: PistonState | undefined): readonly Block[] {
  if (!state) return candidates;
  const extended = String(state !== "Retracted");
  return candidates.filter(({ states }) => states.extended === extended);
}
