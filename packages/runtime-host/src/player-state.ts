import { world, type Player } from "@minecraft/server";
import type { StateCriterion } from "@je2be/core/host";
import { javaArmor } from "./attributes.ts";

// The player state behind Java's read-only score criteria (#2052). Java compares it at the end of every tick with what it
// saw the tick before, and writes the scores of what changed. A player who joins or respawns has nothing to compare with.

const HEALTH_PER_LEVEL = 4;
/**
 * The health that `absorption` still adds. Bedrock shows only the effect, so the hits it takes are counted here. A new
 * effect fills it up as in Java, while Bedrock adds to what is left (poc/player-criteria).
 */
const absorbing = new Map<string, {left: number; duration: number}>();
const full = (amplifier: number) => HEALTH_PER_LEVEL * (amplifier + 1);

export function trackAbsorption(): void {
  world.afterEvents.effectAdd.subscribe(({entity, effect}) => {
    if (/^(?:minecraft:)?absorption$/.test(effect.typeId)) absorbing.set(entity.id, {left: full(effect.amplifier), duration: effect.duration});
  }, {entityTypes: ["minecraft:player"]});
  world.afterEvents.entityHurt.subscribe(({hurtEntity, damage}) => {
    const known = absorbing.get(hurtEntity.id);
    if (known) known.left = Math.max(0, known.left - damage);
  }, {entityTypes: ["minecraft:player"]});
}

function absorption(player: Player): number {
  const effect = player.getEffect("absorption");
  if (!effect) { absorbing.delete(player.id); return 0; }
  const known = absorbing.get(player.id), {duration} = effect;
  // Bedrock reports no event when a longer or stronger effect replaces the active one.
  const left = !known || duration > known.duration ? Math.max(known?.left ?? 0, full(effect.amplifier)) : known.left;
  absorbing.set(player.id, {left, duration});
  return left;
}

type State = Record<StateCriterion, number>;
function read(player: Player): State {
  const health = player.getComponent("minecraft:health")?.currentValue ?? 0;
  return {
    health: health > 0 ? health + absorption(player) : 0, food: player.getComponent("minecraft:player.hunger")?.currentValue ?? 0,
    level: player.level, armor: javaArmor(player),
  };
}

export class PlayerStates {
  private seen = new Map<string, State>();

  /** Take the current state as seen. */
  start(): void { this.seen = new Map(world.getPlayers().map(player => [player.id, read(player)])); }

  /** Report what changed since the last call or `start`, as the scores Java writes. */
  compare(changed: (holder: string, criterion: StateCriterion, score: number) => void): void {
    const seen = new Map<string, State>();
    for (const player of world.getPlayers()) {
      const now = read(player), last = this.seen.get(player.id), before = last && !(last.health <= 0 && now.health > 0) ? last : undefined;
      seen.set(player.id, now);
      for (const criterion of Object.keys(now) as StateCriterion[]) {
        if (now[criterion] !== before?.[criterion]) changed(player.name, criterion, Math.ceil(now[criterion]));
      }
    }
    this.seen = seen;
  }
}
