// The input shared by Java and BDS for the criteria that count kills (#2053). Every trial runs the same functions.
export const bot = "KillBot", peer = "KillPeer";
export const killCriteria = {
  total: "totalKillCount", players: "playerKillCount", mobs: "minecraft.custom:minecraft.mob_kills", pvp: "minecraft.custom:minecraft.player_kills",
  cow: "minecraft.killed:minecraft.cow", zombie: "minecraft.killed:minecraft.zombie", player: "minecraft.killed:minecraft.player",
  by_zombie: "minecraft.killed_by:minecraft.zombie", by_wolf: "minecraft.killed_by:minecraft.wolf", by_creeper: "minecraft.killed_by:minecraft.creeper", by_player: "minecraft.killed_by:minecraft.player",
};
export const names = Object.keys(killCriteria);

const only = (type: string) => `@e[type=${type},tag=mob,limit=1]`;
const cow = only("cow"), zombie = only("zombie"), wolf = only("wolf"), cat = only("cat"), arrow = only("arrow");
const summon = (type: string, x: number, nbt = "") => `summon ${type} ${x} -60 8 {Tags:["mob"]${nbt}}`;
const still = ",NoAI:1b";
const hit = (victim: string, by: string, amount = 1000) => `damage ${victim} ${amount} ${by === bot || by === peer ? "player" : "mob"}_attack by ${by}`;
const plain = (victim: string) => `damage ${victim} 1000 minecraft:generic_kill`;
const own = (pet: string, owner: string) => `data modify entity ${pet} Owner set from entity ${owner} UUID`;

/** Commands of one function, ticks to wait, or what the test does from outside the functions. */
export type KillStep = string[] | number | "melee" | "wither_cow" | "wither_bot" | "creeper";
export const killTrials: Record<string, {mobs?: string[]; steps: KillStep[]}> = {
  melee: {mobs: [summon("cow", 8, still)], steps: ["melee"]},
  damage: {mobs: [summon("cow", 8, still)], steps: [[hit(cow, bot)]]},
  zombie: {mobs: [summon("zombie", 12, still)], steps: [[hit(zombie, bot)]]},
  arrow: {mobs: [summon("cow", 8, still), summon("arrow", 12, ",NoGravity:1b")], steps: [[`damage ${cow} 1000 minecraft:arrow by ${arrow} from ${bot}`]]},
  nobody: {mobs: [summon("cow", 8, still)], steps: [[plain(cow)]]},
  mob: {mobs: [summon("cow", 8, still), summon("zombie", 12, still)], steps: [[hit(cow, zombie)]]},
  kill_as: {mobs: [summon("cow", 8, still)], steps: [[`execute as ${bot} run kill ${cow}`]]},
  // A player who has hit the victim is credited for a while, whatever kills it.
  credit: {mobs: [summon("cow", 8, still)], steps: [[hit(cow, bot, 1)], 20, [plain(cow)]]},
  credit_same: {mobs: [summon("cow", 8, still)], steps: [[hit(cow, bot, 1), `kill ${cow}`]]},
  credit_mob: {mobs: [summon("cow", 8, still), summon("zombie", 12, still)], steps: [[hit(cow, bot, 1)], 20, [hit(cow, zombie)]]},
  credit_event: {mobs: [summon("cow", 8, still)], steps: [[hit(cow, bot, 1)], 20, "wither_cow"]},
  credit_expired: {mobs: [summon("cow", 8, still)], steps: [[hit(cow, bot, 1)], 110, [plain(cow)]]},
  credit_other: {mobs: [summon("cow", 8, still)], steps: [[hit(cow, bot, 1)], 20, [hit(cow, peer)]]},
  health: {mobs: [summon("cow", 8, still)], steps: [[hit(cow, bot, 1)], 20, [`data merge entity ${cow} {Health:0f}`]]},
  wolf: {mobs: [summon("cow", 8, still), summon("wolf", 12, still)], steps: [[own(wolf, bot)], 5, [hit(cow, wolf)]]},
  wolf_credit: {mobs: [summon("cow", 8, still), summon("wolf", 12, still)], steps: [[own(wolf, bot)], 5, [hit(cow, wolf, 1)], 20, [plain(cow)]]},
  wolf_wild: {mobs: [summon("cow", 8, still), summon("wolf", 12, still)], steps: [[hit(cow, wolf)]]},
  cat: {mobs: [summon("cow", 8, still), summon("cat", 12, still)], steps: [[own(cat, bot)], 5, [hit(cow, cat)]]},
  stand: {mobs: [summon("armor_stand", 8)], steps: [[hit(only("armor_stand"), bot), hit(only("armor_stand"), bot)]]},
  pvp: {steps: [[hit(peer, bot)]]},
  pvp_credit: {steps: [[hit(peer, bot, 1)], 20, [`kill ${peer}`]]},
  pvp_wolf: {mobs: [summon("wolf", 12, still)], steps: [[own(wolf, bot)], 5, [hit(peer, wolf)]]},
  self: {steps: [[hit(bot, bot)]]},
  by_nobody: {steps: [[plain(bot)]]},
  by_zombie: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, zombie)]]},
  by_wolf: {mobs: [summon("wolf", 12, still)], steps: [[hit(bot, wolf)]]},
  by_zombie_before: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, zombie, 2)], 20, [plain(bot)]]},
  by_zombie_kill: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, zombie, 2)], 20, [`kill ${bot}`]]},
  by_zombie_event: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, zombie, 2)], 20, "wither_bot"]},
  /** The attacker is gone when the player dies. */
  by_creeper: {steps: ["creeper"]},
  by_zombie_late: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, zombie, 2)], 110, [plain(bot)]]},
  by_zombie_dead: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, zombie, 2)], 20, [`kill ${zombie}`], 30, [plain(bot)]]},
  by_both: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, peer, 2)], 20, [hit(bot, zombie)]]},
  by_player_then_mob_late: {mobs: [summon("zombie", 12, still)], steps: [[hit(bot, peer, 2)], 60, [hit(bot, zombie, 2)], 60, [plain(bot)]]},
};

export const holders = [bot, peer];
/** What the line after the step's commands reads. */
const see = holders.flatMap(holder => names.map(name => `scoreboard players operation ${holder} next_${name} = ${holder} ${name}`));
export const functions: Record<string, string[]> = {
  "probe:init": names.flatMap(name => [`scoreboard objectives add ${name} ${killCriteria[name as keyof typeof killCriteria]}`, `scoreboard objectives add next_${name} dummy`]),
  "probe:zero": [`kill @e[tag=mob]`, ...holders.flatMap(holder => names.flatMap(name => [`scoreboard players set ${holder} ${name} 0`, `scoreboard players set ${holder} next_${name} 0`]))],
};
for (const [name, {mobs = [], steps}] of Object.entries(killTrials)) {
  functions[`probe:${name}_mobs`] = mobs;
  steps.forEach((step, index) => { if (Array.isArray(step)) functions[`probe:${name}_${index}`] = [...step, ...see]; });
}

/** One objective per type for a player's kill of one and a player's death by one. */
export const typeFunctions = (types: readonly string[]): Record<string, string[]> =>
  ({"probe:types": types.flatMap(type => [`scoreboard objectives add k_${type} minecraft.killed:minecraft.${type}`, `scoreboard objectives add b_${type} minecraft.killed_by:minecraft.${type}`])});
/** Java only: a new entity of the type, then the peer dies by it, then the bot kills it. Projectiles and the like do not take the damage. The server disconnects a player who hovers. */
export const typeSummon = (type: string): string[] => [`tp ${bot} 8.5 -60 5.5`, `tp ${peer} 4.5 -60 5.5`, "kill @e[tag=one]", `summon ${type} 8 -40 8 {Tags:["one"],NoAI:1b,NoGravity:1b}`];
export const typeDeath = `damage ${peer} 1000 minecraft:generic_kill by @e[tag=one,limit=1]`;
export const typeKill = `damage @e[tag=one,limit=1] 100000 minecraft:player_attack by ${bot}`;
