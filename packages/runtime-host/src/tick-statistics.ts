import { system, world, type Player } from "@minecraft/server";
import type { TickCriterion } from "@je2be/core/host";

// Java's statistics that go up with a player's ticks, or with what only reading the player in every tick shows (#2183).

const custom = <T extends string>(name: T) => `minecraft.custom:minecraft.${name}` as const;
/** A player who leaves the ground by a step or a slope rises less than this in the first tick (poc/score-statistics). */
const JUMP_RISE = 0.1;

interface Sample { tick: number; alive?: boolean; sleeping?: boolean; ground?: {on: boolean; y: number} }
/** One more, or the new value. */
export type StatisticChange = "add" | {set: number};

export class TickStatistics {
  private seen = new Map<string, Sample>();
  /** The names of the players whom the last `read` found dead. */
  private readonly dead = new Set<string>();

  /** Whether the last `read` has counted this player's death. Bedrock reports some deaths, as by an effect, only after it. */
  countedDeath(holder: string): boolean { return this.dead.has(holder); }

  /** What this tick changes for each player online. Only what `wanted` needs is read from Bedrock. */
  read(wanted: ReadonlySet<TickCriterion>): [holder: string, changes: Map<TickCriterion, StatisticChange>][] {
    const tick = system.currentTick, seen = new Map<string, Sample>();
    this.dead.clear();
    const result = world.getPlayers().map((player): [string, Map<TickCriterion, StatisticChange>] => {
      const last = this.seen.get(player.id), sample: Sample = {tick};
      seen.set(player.id, sample);
      const found = changes(player, wanted, sample, last?.tick === tick - 1 ? last : undefined);
      if (sample.alive === false) this.dead.add(player.name);
      return [player.name, found];
    });
    this.seen = seen;
    return result;
  }
}

/** `last` is the sample of the tick before. Without it nothing can be told to have begun in this tick. */
function changes(player: Player, wanted: ReadonlySet<TickCriterion>, sample: Sample, last: Sample | undefined): Map<TickCriterion, StatisticChange> {
  const found = new Map<TickCriterion, StatisticChange>();
  const add = (name: TickCriterion, when: () => boolean = () => true) => { if (wanted.has(name) && when()) found.set(name, "add"); };
  add(custom("play_time"));
  add(custom("total_world_time"));
  add(custom("sneak_time"), () => player.isSneaking);
  if (wanted.has(custom("time_since_death")) || wanted.has(custom("time_since_rest"))) sample.alive = (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
  const died = sample.alive === false && last?.alive === true;
  add(custom("time_since_death"), () => sample.alive === true);
  if (died && wanted.has(custom("time_since_death"))) found.set(custom("time_since_death"), {set: 0});
  if (wanted.has(custom("time_since_rest")) || wanted.has(custom("sleep_in_bed")) || wanted.has(custom("sleep_in_straw_bed"))) {
    const sleeping = sample.sleeping = player.isSleeping;
    add(custom("time_since_rest"), () => !sleeping);
    // Java still counts the tick of the death here.
    if (died && wanted.has(custom("time_since_rest"))) found.set(custom("time_since_rest"), {set: 1});
    if (sleeping && last?.sleeping === false) {
      if (wanted.has(custom("time_since_rest"))) found.set(custom("time_since_rest"), {set: 0});
      // Java counts a straw bed only as such.
      if (wanted.has(custom("sleep_in_bed")) || wanted.has(custom("sleep_in_straw_bed"))) {
        add(player.dimension.getBlock(player.location)?.typeId === "minecraft:straw_bed" ? custom("sleep_in_straw_bed") : custom("sleep_in_bed"));
      }
    }
  }
  if (wanted.has(custom("jump"))) {
    const {on, y} = sample.ground = {on: player.isOnGround, y: player.location.y};
    if (!on && last?.ground?.on && y > last.ground.y + JUMP_RISE && player.isJumping && !player.isInWater) add(custom("jump"));
  }
  return found;
}
