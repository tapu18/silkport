import type { CommandIR } from "../../command/parser.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { entityTarget, resolvePosition, type ExecutionContext, type Position } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import { invalidCapability, type CapabilityInput, type CapabilityResult } from "../capability.ts";
import { selectOne } from "../entity/rotate.ts";
import { damageType, type DamageType } from "./types.ts";

/** One `damage` command for the host. `direct` hits and pushes the target, `causing` is who attacked. */
export interface DamageRequest {
  amount: number;
  /** Java ID. */
  type: string;
  /** How a type of a data pack hurts. Java's own types are known by their ID. */
  definition?: DamageType;
  direct?: string;
  causing?: string;
  /** Where the damage comes from (`at`). */
  from?: Position;
}

/** Starts the warning for a line whose damage type has no Bedrock cause. */
export const damageCauseLoss = "damage: BE に同じダメージの原因がないため、死亡メッセージなどの原因が変わる: ";
/** Starts the note on a command block whose damage type is one of a data pack. The report on its definition has the details (#1207). */
export const damageTypeLoss = "damage: データパックのダメージ種別を、扱いの近い BE の原因で与える: ";
/** Starts the reason of a line whose damage type neither Java nor a data pack defines. */
export const damageTypeUnsupported = "unsupported damage type: ";

type DamageTypes = ReadonlyMap<string, DamageType>;
type DamageLine = {type: string; amount: number; target: NonNullable<ReturnType<typeof entityTarget>>; by?: DamageLine["target"]; from?: DamageLine["target"]; nodes: NonNullable<CommandIR["command"]>["nodes"]};

function readDamage({command}: CommandIR): DamageLine | string {
  if (command?.name !== "damage") return "not a runtime damage";
  const argument = (name: string) => command.nodes.find(node => node.kind === "argument" && node.name === name)?.value;
  const amount = argument("amount"), given = argument("damageType");
  if (amount?.kind !== "number" || given && given.kind !== "resource") return "unsupported damage arguments";
  const type = given?.kind === "resource" ? given.id : "minecraft:generic";
  const [target, by, from] = ["target", "entity", "cause"].map(name => argument(name)).map(value => value && (entityTarget(value) ?? null));
  if (!target || by === null || from === null) return "unsupported selector";
  return {type, amount: amount.value, target, ...(by && {by}), ...(from && {from}), nodes: command.nodes};
}

/** The issue of a `damage` that a command block holds: BE runs none as it is. */
export function damageRewriteIssue(nodes: DamageLine["nodes"]): string {
  const line = readDamage({source: "", context: [], command: {name: "damage", nodes}});
  if (typeof line === "string") return line;
  const known = damageType(line.type);
  return !known ? damageTypeLoss + line.type : known.substitute ? damageCauseLoss + line.type : "damage の実行にはランタイムが必要";
}

/** The type of a `damage` that is not one of Java's own. Data packs have to define it. A type with a macro hole is not known yet. */
export function packTypeOf(ir: CommandIR, macro = ir.macro): string | undefined {
  const line = readDamage(ir), start = ir.command?.nodes.find(node => node.name === "damageType")?.start;
  if (macro?.arguments.some(argument => argument.start === start)) return;
  return typeof line === "string" || damageType(line.type) ? undefined : line.type;
}
/** Why a `damage` fails whose type no data pack defines, as `runtimeCommandRejection` words it. */
export function damageTypeRejection(ir: CommandIR, types: DamageTypes): string | undefined {
  const type = packTypeOf(ir);
  return type === undefined || types.has(type) ? undefined : `unsupported runtime command: damage: ${damageTypeUnsupported}${type}`;
}

const fail = (error: string): ExecutionResult => ({success: false, error});

/**
 * `damage` (#962). BE's own command takes only whole amounts and does not report damage that the cooldown absorbs, so the
 * host hurts the entity. Java succeeds with 1 when the target was hurt.
 */
export const damageRuntime = {
  assess(input: CapabilityInput): CapabilityResult {
    if (input.status === "invalid") return invalidCapability(input);
    const line = readDamage(input.ir);
    if (typeof line === "string") return {status: "unsupported", reason: line, warnings: [], requiredContext: []};
    return {status: "runtime", reason: "damage", warnings: damageType(line.type)?.substitute ? [damageCauseLoss + line.type] : [], requiredContext: []};
  },
  execute(state: RuntimeState, ir: CommandIR, context: ExecutionContext): ExecutionResult {
    const line = readDamage(ir);
    if (typeof line === "string") return fail(line);
    const changed = state.damageTypes.get(line.type);
    if (!changed && !damageType(line.type)) return fail(damageTypeUnsupported + line.type);
    const damage = state.host?.damageEntity;
    if (!damage) return fail("unsupported damage: host cannot hurt entities");
    const target = selectOne(state, context, line.target);
    if ("success" in target) return target;
    const direct = line.by && selectOne(state, context, line.by);
    if (direct && "success" in direct) return direct;
    const causing = line.from ? selectOne(state, context, line.from) : direct;
    if (causing && "success" in causing) return causing;
    const location = line.nodes.find(node => node.kind === "argument" && node.name === "location");
    return damage(target.id, {
      amount: line.amount, type: line.type, ...(changed && {definition: changed}), ...(direct && {direct: direct.id}), ...(causing && {causing: causing.id}),
      ...(location && {from: resolvePosition(location, ir.source, context, state.host)}),
    });
  },
};
