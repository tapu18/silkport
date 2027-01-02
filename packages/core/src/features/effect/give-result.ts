// 委譲した effect give の結果値（#917）。BE は対象の数や、効果が変わったかによらず成功数 1 を返す。
import type { EntitySelector } from "../../command/arguments.ts";
import type { CommandIR } from "../../command/parser.ts";
import { clearGlowing, clearsAllEffects } from "./glowing.ts";
import { isLivingType } from "../entity/living.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { entityTarget, selectRuntimeEntities, type ExecutionContext } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";

type Command = NonNullable<CommandIR["command"]>;
/** Turns Bedrock's report of the delegated command into Java's result. */
export type EffectResult = (reported: ExecutionResult) => ExecutionResult;

const instant = new Set(["minecraft:instant_health", "minecraft:instant_damage", "minecraft:saturation"]);

/** Whether a later command or block can observe the line's success or result. In a chain, the next block can. */
const observed = (state: RuntimeState, source: string): boolean =>
  state.host?.nativeBlockConditions === true || /\bstore (?:result|success)\b|\breturn run\b/.test(source);

/**
 * The selector without a limit when Bedrock may pick other entities than the runtime (random or arbitrary order).
 * Comparing every candidate before and after the command then still counts the ones Bedrock picked.
 */
function candidates(selector: EntitySelector): EntitySelector {
  const {variable, arguments: args} = selector;
  const sort = args.find(({key}) => key === "sort")?.value;
  const order = sort?.kind === "string" ? sort.value : variable === "r" ? "random" : variable === "p" || variable === "n" ? "nearest" : "arbitrary";
  if (variable === "s" || order === "nearest" || order === "furthest") return selector;
  const all = {p: "a", r: "a", n: "e"}[variable] ?? variable;
  return {variable: all, arguments: args.filter(({key}) => key !== "limit" && key !== "sort")};
}

/**
 * Call before delegating `effect give`. Java counts the targets whose effect changed and fails when none did: an equal
 * or lower level that does not last longer, and any weaker effect, change nothing. Bedrock leaves the same effects
 * behind, so the effects before and after the command tell the count. Undefined when nothing reads the result or the
 * targets cannot be read; Bedrock's report is then used as it is. An `effect clear` of every effect also ends the glow,
 * which the runtime keeps (#2204), and counts the entities that had an effect.
 */
export function watchEffect(state: RuntimeState, command: Command, source: string, context: ExecutionContext): EffectResult | undefined {
  if (clearsAllEffects(command)) return clearGlowing(state, command, context, observed(state, source));
  if (command.name !== "effect" || command.nodes[0]?.name !== "give" || !observed(state, source)) return;
  const read = state.host?.readEntityEffect;
  const target = entityTarget(command.nodes.find(node => node.name === "targets")?.value);
  const effect = command.nodes.find(node => node.name === "effect")?.value;
  if (!read || !target || effect?.kind !== "resource") return;
  const isInstant = instant.has(effect.id);
  // Instant effects cannot be read back: every living target counts, so the limit has to stay.
  const selected = selectRuntimeEntities(state, context, isInstant || target.kind !== "selector" ? target : {...target, selector: candidates(target.selector)});
  if (!Array.isArray(selected)) return;
  const living = selected.filter(entity => isLivingType(entity.type)).map(entity => entity.id);
  const settle = (count: number): ExecutionResult => count ? {success: true, result: count} : {success: false, error: "the effect changed no entity"};
  if (isInstant) return reported => reported.success ? settle(living.length) : reported;
  const before = living.map(id => read(id, effect.id));
  if (before.some(value => !value)) return;
  return reported => {
    if (!reported.success) return reported;
    let count = 0;
    for (const [index, id] of living.entries()) {
      const after = read(id, effect.id), previous = before[index]!.effect;
      if (!after) return reported;
      if (after.effect && (after.effect.amplifier !== previous?.amplifier || after.effect.duration !== previous.duration)) count++;
    }
    return settle(count);
  };
}
