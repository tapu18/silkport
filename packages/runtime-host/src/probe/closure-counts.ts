import type { LineClosures, RuntimeState } from "@je2be/core/host";
import type { ClosureCounts } from "../../../bridge/src/probe-contract.ts";

/** What the session has assembled so far. Names no function: refused ones are counted by reason. */
export function closureCounts(state: RuntimeState | undefined): ClosureCounts {
  const closures = state?.closures as LineClosures | undefined, refused: Record<string, number> = {};
  for (const reason of closures?.refused.values() ?? []) refused[reason] = (refused[reason] ?? 0) + 1;
  return {on: !!closures, entered: closures?.entered ?? 0, assembled: closures?.assembled ?? 0, kinds: {...closures?.kinds}, reasons: {...closures?.reasons}, refused};
}
