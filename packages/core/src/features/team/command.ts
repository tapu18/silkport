import type { CommandIR } from "../../command/parser.ts";
import type { RuntimeState } from "../../runtime/command.ts";
import { entityTarget, findEntity, scoreHolder, selectRuntimeEntities, type ExecutionContext } from "../../runtime/context.ts";
import type { ExecutionResult } from "../../runtime/index.ts";
import { invalidCapability, type CapabilityInput, type CapabilityResult } from "../capability.ts";

type Command = NonNullable<CommandIR["command"]>;
const operations: ReadonlySet<string> = new Set(["add", "remove", "empty", "join", "leave"]);
const fail = (error: string): Extract<ExecutionResult, {success: false}> => ({success: false, error});
const ok = (result: number): ExecutionResult => ({success: true, result});
const members = ({nodes}: Command) => nodes.find(({kind, name}) => kind === "argument" && name === "members")?.value;

/** The holders that `join` or `leave` names. Without an argument, `join` takes the executor. */
function holders(state: RuntimeState, command: Command, context: ExecutionContext): string[] | Extract<ExecutionResult, {success: false}> {
  const value = members(command);
  if (!value) {
    const executor = context.executor === undefined ? undefined : findEntity(state.host, context.executor);
    return executor ? [scoreHolder(executor)] : fail("team join requires an entity");
  }
  if (value.kind === "name") {
    const named = value.value === "*" ? state.scores.trackedHolders() : [value.value];
    return named.length ? named : fail("no execution targets");
  }
  const target = entityTarget(value);
  if (!state.host || !target) return fail("unsupported entity selection");
  const entities = selectRuntimeEntities(state, context, target);
  if (!Array.isArray(entities)) return entities;
  return entities.length ? entities.map(scoreHolder) : fail("no execution targets");
}

/**
 * `team add`, `remove`, `empty`, `join` and `leave` (#1976). BE has no teams: the runtime keeps who is in which, for `team=`
 * and predicates. The display name is dropped, because nothing shows it. Results measured on Java 26.3:
 * docs/findings/05-コマンドの意味の違い/1976-team-membership.md. `team modify` and `team list` are not here.
 */
export const teamRuntime = {
  owns: ({command}: CommandIR): boolean => command?.name === "team" && operations.has(command.nodes[0]?.name ?? ""),
  assess(input: CapabilityInput): CapabilityResult {
    if (input.status === "invalid") return invalidCapability(input);
    const {ir} = input, value = ir.command && members(ir.command);
    const reason = !teamRuntime.owns(ir) ? "not a team membership command" : value && !entityTarget(value) ? "members: unsupported selector" : undefined;
    return {status: reason ? "unsupported" : "runtime", reason: reason ?? "team", warnings: [], requiredContext: []};
  },
  execute(state: RuntimeState, ir: CommandIR, context: ExecutionContext): ExecutionResult {
    const command = ir.command!, {teams} = state.scores, operation = command.nodes[0]?.name;
    if (operation === "leave") {
      const leaving = holders(state, command, context);
      if (!Array.isArray(leaving)) return leaving;
      // Since 26.3 it counts those who were in a team, unlike `join`, which counts everyone named.
      const left = leaving.filter(holder => teams.leave(holder)).length;
      return ok(state.versionRules.teamLeaveCountsAll ? leaving.length : left);
    }
    const argument = command.nodes.find(({kind, name}) => kind === "argument" && name === "team")?.value;
    // `add` takes any word, the others the name of a team.
    if (argument?.kind !== "word" && argument?.kind !== "string") return fail("unsupported team form");
    const team = argument.value;
    if (operation === "add") return teams.add(team) ? ok(teams.count) : fail("team exists");
    if (!teams.has(team)) return fail("unknown team");
    switch (operation) {
      case "remove": teams.remove(team); return ok(teams.count);
      case "empty": {
        const count = teams.size(team);
        if (!count) return fail("team has no members");
        teams.empty(team);
        return ok(count);
      }
      case "join": {
        const joining = holders(state, command, context);
        if (!Array.isArray(joining)) return joining;
        for (const holder of joining) teams.join(holder, team);
        return ok(joining.length);
      }
    }
    return fail("unsupported team form");
  },
};
