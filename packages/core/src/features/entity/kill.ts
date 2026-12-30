import type { CommandIR } from "../../command/parser.ts";
import type { CapabilityInput, CapabilityResult } from "../capability.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { entityTarget, selectRuntimeEntities, type ExecutionContext } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import { needsRuntimeSelection } from "./runtime-selector.ts";

/**
 * Whether a selector, as BE text, can select an entity of one of these types (without `minecraft:`).
 * Player names and `@a`/`@p` select only players; a `type=` can exclude the types.
 */
export function selectsTypes(target: string, types: readonly string[]): boolean {
  if (!target.startsWith("@") || /^@[ap](?![\w])/.test(target)) return false;
  const named = [...target.matchAll(/[[,]\s*type\s*=\s*(!?)\s*([^,\]\s]+)/g)].map(([, not, id]) => ({not: not === "!", id: id!.replace(/^minecraft:/, "")}));
  return types.some(type => named.every(({not, id}) => not !== (id === type)));
}

/** `kill <selector>` whose selector needs the runtime. Other kills keep their native rewrite. */
function runtimeKillTarget(ir: CommandIR) {
  const command = ir.command;
  if (command?.name !== "kill" || command.nodes.length !== 1) return;
  const value = command.nodes[0]!.value;
  if (!needsRuntimeSelection(value)) return;
  return entityTarget(value);
}

/**
 * The runtime selects the entities and kills each with the host's `killEntity`, as a delegated `kill` would.
 * Java fails with no target and otherwise returns the number of entities killed.
 */
export const killRuntime = {
  assess(input: CapabilityInput): CapabilityResult {
    const runtime = input.status === "parsed" && runtimeKillTarget(input.ir) !== undefined;
    return {status: runtime ? "runtime" : "unsupported", reason: "kill with a runtime selector", warnings: [], requiredContext: []};
  },
  execute(state: RuntimeState, ir: CommandIR, context: ExecutionContext): ExecutionResult {
    const target = runtimeKillTarget(ir);
    if (!target) return {success: false, error: "not a runtime kill"};
    const kill = state.host?.killEntity;
    if (!kill) return {success: false, error: "kill host is unavailable"};
    const entities = selectRuntimeEntities(state, context, target);
    if (!Array.isArray(entities)) return entities;
    if (!entities.length) return {success: false, error: "no entity was found"};
    for (const entity of entities) {
      const result = kill(entity.id);
      if (!result.success) return result;
    }
    return {success: true, result: entities.length};
  },
};
