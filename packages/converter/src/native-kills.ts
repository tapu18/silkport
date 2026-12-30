// BE のコマンドブロックに残る `kill` から、防具立ての装備を落とさない関数を作る（#741）。
import { rewriteCommand, selectsTypes, type CommandIR, type RewriteContext } from "@je2be/core";

/** Path in the pack's `functions` directory, without the extension, and the lines. */
export type PackFunctions = ReadonlyMap<string, readonly string[]>;

const stripFunction = "je2be/kill/strip";
const slots = ["armor.head", "armor.chest", "armor.legs", "armor.feet", "weapon.mainhand", "weapon.offhand"];
const stand = ["armor_stand"];

/**
 * BE's `kill` drops an armor stand's equipment, and Java's does not. A command block cannot remove an entity otherwise,
 * so the `kill` moves to a function that empties the equipment first. `if entity` keeps the success of the block: it
 * fails without a target, and succeeds once for all targets, as in Java. BE's own `kill` counts every target, which a
 * comparator shows (docs/findings, #741).
 */
export class NativeKills {
  readonly functions = new Map<string, readonly string[]>();
  private readonly paths = new Map<string, string>();
  private readonly ctx: RewriteContext;

  constructor(ctx: RewriteContext) {
    this.ctx = ctx;
  }

  /** The BE command to use instead of `native`, the rewritten form of `ir`, or undefined when `native` is right as it is. */
  replace(ir: CommandIR, native: string): string | undefined {
    if (ir.command?.name !== "kill") return;
    const [node] = ir.command.nodes;
    const target = node ? this.bedrockTarget(ir.source.slice(node.start, node.end)) : "@s";
    if (target === undefined || !selectsTypes(target, stand) || !this.executorCanBeStand(ir, target)) return;
    const kill = node ? `kill ${target}` : "kill";
    if (!native.endsWith(kill)) return;
    return `${native.slice(0, -kill.length)}execute if entity ${target} run function ${this.functionFor(target)}`;
  }

  private bedrockTarget(target: string): string | undefined {
    const rewritten = rewriteCommand(`kill ${target}`, this.ctx);
    return rewritten.status === "rewritten" || rewritten.status === "unchanged" ? rewritten.command.slice("kill ".length) : undefined;
  }

  /** `kill @s` kills the executor, which the last `as` may limit to other types. */
  private executorCanBeStand(ir: CommandIR, target: string): boolean {
    if (!/^@s(?!\w)/.test(target)) return true;
    const step = ir.context.findLast(({ kind }) => kind === "as" || kind === "on" || kind === "summon");
    if (!step) return false; // A command block is no entity.
    const [node] = step.nodes;
    if (step.kind !== "as" || !node) return true;
    const selector = this.bedrockTarget(ir.source.slice(node.start, node.end));
    return selector === undefined || selector.startsWith("@s") || selectsTypes(selector, stand);
  }

  private functionFor(target: string): string {
    let path = this.paths.get(target);
    if (!path) {
      if (!this.functions.size) this.functions.set(stripFunction, slots.map(slot => `replaceitem entity @s[type=armor_stand] slot.${slot} 0 air`));
      path = `je2be/kill/${this.paths.size}`;
      this.paths.set(target, path);
      this.functions.set(path, [`execute as ${target} run function ${stripFunction}`, `kill ${target}`]);
    }
    return path;
  }
}
