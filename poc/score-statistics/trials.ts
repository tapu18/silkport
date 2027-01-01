// The same operations for Java's Carpet players and Bedrock's simulated players (#2055). Every trial has its own player.

export interface DamageTrial {
  /** Dealt one after another within the cooldown. */
  amounts: number[];
  type: string;
  cause: string;
  armor?: true;
  effect?: [id: string, amplifier: number];
  by?: "cow";
  mode?: "creative";
}
const generic = {type: "minecraft:mob_attack", cause: "entityAttack"};
export const damageTrials: Record<string, DamageTrial> = {
  plain: {...generic, amounts: [5]},
  tiny: {...generic, amounts: [0.04]},
  half: {...generic, amounts: [0.05]},
  fraction: {...generic, amounts: [1.26]},
  armor: {...generic, amounts: [10], armor: true},
  armor_magic: {type: "minecraft:magic", cause: "magic", amounts: [5], armor: true},
  resistance: {...generic, amounts: [10], effect: ["resistance", 1]},
  absorption_part: {...generic, amounts: [10], effect: ["absorption", 0]},
  absorption_all: {...generic, amounts: [3], effect: ["absorption", 0]},
  cooldown_more: {...generic, amounts: [5, 8]},
  cooldown_less: {...generic, amounts: [5, 3]},
  by_cow: {...generic, amounts: [6], by: "cow"},
  lethal: {...generic, amounts: [100]},
  creative: {...generic, amounts: [5], mode: "creative"},
};
/** `kill`, and a fall of 10 blocks. */
export const otherDamage = ["kill", "fall"] as const;

export const jumpTrials = ["idle", "once", "three", "held", "low_ceiling", "jump_boost", "creative", "drop", "slime", "step_up", "levitation", "water"] as const;
export type JumpTrial = typeof jumpTrials[number];
/** A jump takes 12 ticks, so this ends in the middle of the fifth. */
export const HELD_TICKS = 54;

export const damageNames = [...Object.keys(damageTrials), ...otherDamage];
export const damageAt = (name: string): [number, number, number] => [2.5 + 3 * damageNames.indexOf(name), -60, 8.5];
export const jumpAt = (name: JumpTrial): [number, number, number] => [2.5 + 4 * jumpTrials.indexOf(name), -60, 24.5];
/** Blocks around the jump trials, as `setblock` / `fill` arguments that both editions accept. */
export function jumpBlocks(): string[] {
  const at = (name: JumpTrial) => jumpAt(name).map(Math.floor) as [number, number, number];
  const [cx, cy, cz] = at("low_ceiling"), [sx, sy, sz] = at("slime"), [ux, uy, uz] = at("step_up"), [wx, wy, wz] = at("water");
  return [
    `setblock ${cx} ${cy + 2} ${cz} stone`,
    `setblock ${sx} ${sy - 1} ${sz} SLIME`,
    // A row of slabs to walk onto, and a wall behind it.
    `fill ${ux} ${uy} ${uz + 2} ${ux} ${uy} ${uz + 6} SLAB`,
    `fill ${ux} ${uy} ${uz + 7} ${ux} ${uy + 2} ${uz + 7} stone`,
    `fill ${wx - 1} ${wy} ${wz - 1} ${wx + 1} ${wy + 3} ${wz + 1} glass`,
    `fill ${wx} ${wy} ${wz} ${wx} ${wy + 3} ${wz} water`,
  ];
}
