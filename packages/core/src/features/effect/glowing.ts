import type { CommandIR } from "../../command/parser.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { entityTarget, selectRuntimeEntities, type ExecutionContext, type RuntimeEntity } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import { invalidCapability, type CapabilityInput, type CapabilityResult } from "../capability.ts";
import { isLivingType } from "../entity/living.ts";
import { addLayer, type EffectLayer } from "./layers.ts";

type Command = NonNullable<CommandIR["command"]>;
const GLOWING = "minecraft:glowing";
/** The warning for a glow, given where it is given. */
export const glowingDisplayLoss = "effect: BE に発光の効果がないため、対象と残り時間だけを持ち、輪郭の光は表示しない";

const argument = ({nodes}: Command, name: string) => nodes.find(node => node.kind === "argument" && node.name === name)?.value;
const fail = (error: string): Extract<ExecutionResult, {success: false}> => ({success: false, error});
const settle = (count: number): ExecutionResult => count ? {success: true, result: count} : fail("the effect changed no entity");
/** Java's bosses refuse every effect. */
const takesEffects = ({type}: RuntimeEntity): boolean => isLivingType(type) && type !== "minecraft:ender_dragon" && type !== "minecraft:wither";

/** Whether the command gives or clears the glow by name. */
export function isGlowingCommand(command: Command | undefined): command is Command {
  const effect = command?.name === "effect" ? argument(command, "effect") : undefined;
  // A tag may have the same name (#2191).
  return effect?.kind === "resource" && !effect.tag && effect.id === GLOWING;
}
export const givesGlowing = (command: Command | undefined): boolean => isGlowingCommand(command) && command.nodes[0]?.name === "give";
/** Whether the command clears every effect, the glow among them. */
export const clearsAllEffects = (command: Command | undefined): boolean =>
  command?.name === "effect" && command.nodes[0]?.name === "clear" && !argument(command, "effect");

function givenLayer(command: Command): EffectLayer {
  const seconds = argument(command, "seconds"), amplifier = argument(command, "amplifier"), hidden = argument(command, "hideParticles");
  return {
    duration: command.nodes.some(({kind, name}) => kind === "literal" && name === "infinite") ? -1 : (seconds?.kind === "number" ? seconds.value : 30) * 20,
    amplifier: amplifier?.kind === "number" ? amplifier.value : 0,
    visible: !(hidden?.kind === "bool" && hidden.value),
  };
}

/** The selected entities, or the executor of an `effect clear` without a target. */
function targets(state: RuntimeState, command: Command, context: ExecutionContext): RuntimeEntity[] | Extract<ExecutionResult, {success: false}> {
  const value = argument(command, "targets");
  const target = entityTarget(value ?? {kind: "selector", selector: {variable: "s", arguments: []}});
  if (!state.host || !target) return fail("unsupported entity selection");
  return selectRuntimeEntities(state, context, target);
}

/**
 * `effect give … glowing` and `effect clear … glowing` (#2204). BE has no such effect: the host keeps it for each entity, and
 * nothing shows it. Results measured on Java 26.4.1: docs/findings/05-コマンドの意味の違い/2204-effect-glowing.md.
 */
export const glowingRuntime = {
  assess(input: CapabilityInput): CapabilityResult {
    if (input.status === "invalid") return invalidCapability(input);
    const {command} = input.ir;
    if (!isGlowingCommand(command)) return {status: "unsupported", reason: "not a glowing command", warnings: [], requiredContext: []};
    if (!entityTarget(argument(command, "targets"))) return {status: "unsupported", reason: "targets: unsupported selector", warnings: [], requiredContext: []};
    return {status: "runtime", reason: "glowing", warnings: givesGlowing(command) ? [glowingDisplayLoss] : [], requiredContext: []};
  },
  execute(state: RuntimeState, ir: CommandIR, context: ExecutionContext): ExecutionResult {
    const command = ir.command!, {readGlowing: read, writeGlowing: write} = state.host ?? {};
    if (!read || !write) return fail("unsupported effect: host cannot keep a glow");
    const entities = targets(state, command, context);
    if (!Array.isArray(entities)) return entities;
    const given = givesGlowing(command) ? givenLayer(command) : undefined;
    let count = 0;
    for (const entity of entities) {
      if (!takesEffects(entity)) continue;
      const before = read(entity.id);
      if (!given) {
        if (!before.length) continue;
        write(entity.id, []);
        count++;
        continue;
      }
      const {layers, changed} = addLayer(before, given);
      if (changed || layers.length !== before.length || layers.some((layer, index) => layer.duration !== before[index]!.duration)) write(entity.id, layers);
      if (changed) count++;
    }
    return settle(count);
  },
};

/**
 * Call before delegating an `effect clear` of every effect: the glow goes with the others. Gives what turns Bedrock's report
 * into Java's count of the entities that had an effect, when the line's result is read.
 */
export function clearGlowing(state: RuntimeState, command: Command, context: ExecutionContext, observed: boolean): ((reported: ExecutionResult) => ExecutionResult) | undefined {
  const {anyGlowing, readGlowing: read, writeGlowing: write, hasEffects} = state.host ?? {};
  if (!clearsAllEffects(command) || !read || !write || !observed && !anyGlowing?.()) return;
  const entities = targets(state, command, context);
  if (!Array.isArray(entities)) return;
  let count = 0, known = true;
  for (const {id, type} of entities) {
    if (!isLivingType(type)) continue;
    const glows = read(id).length > 0, others = observed ? hasEffects?.(id) : false;
    if (glows) write(id, []);
    if (others === undefined) known = false;
    if (glows || others) count++;
  }
  // Bedrock fails without an effect of its own, and counts one success for any number of entities.
  return observed && known ? () => settle(count) : undefined;
}
