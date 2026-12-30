import type { ExecutionResult, SignPlacement } from "@je2be/core/host";
import { world } from "@minecraft/server";
import { attempt } from "./host-result.ts";
import { bedrockDimension } from "./native.ts";
import { placedSignClicks } from "./sign-clicks.ts";
import { placedSign, readSign, sameSign, writeSign } from "./sign-nbt.ts";

// 看板の設置（#634 で host.ts から分割）。

export function placeSign(dimension: string, position: [number, number, number], sign: SignPlacement): ExecutionResult {
  const placed = attempt(() => {
    const target = world.getDimension(bedrockDimension(dimension));
    const [x, y, z] = position;
    const at = {x, y, z};
    const block = target.getBlock(at);
    if (!block || (sign.mode === "keep" && !block.isAir)) return false;

    const next = placedSign(sign);
    if (sign.mode === "replace" && block.matches(sign.id, sign.states)) {
      // Java reports success for an NBT-only change. Native BE setblock reports zero for this permutation.
      const component = block.getComponent("minecraft:sign");
      if (!component || sameSign(readSign(block, component), next)) return false;
    } else {
      const states = Object.entries(sign.states).map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`);
      const permutation = states.length ? ` [${states.join(",")}]` : "";
      if (target.runCommand(`setblock ${x} ${y} ${z} ${sign.id}${permutation} ${sign.mode}`).successCount === 0) return false;
    }

    const placed = target.getBlock(at), component = placed?.getComponent("minecraft:sign");
    if (!placed || !component) throw Error("placed block has no sign component");
    writeSign(placed, component, next);
    placedSignClicks(dimension, position, sign.clicks);
    return true;
  });
  if (!placed.ok) return {success: false, error: placed.error.message};
  return placed.value ? {success: true, result: 1} : {success: false, error: "sign placement failed"};
}
