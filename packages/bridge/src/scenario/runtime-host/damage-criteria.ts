// The input shared by Java and BDS for the criteria that count damage (#2182). Every trial runs the same functions.
export const bot = "HurtBot", peer = "HurtPeer";
export const names = ["damage_taken", "damage_absorbed", "damage_resisted", "damage_dealt", "damage_dealt_absorbed", "damage_dealt_resisted"] as const;
export const holders = [bot, peer];

const only = (type: string) => `@e[type=${type},tag=mob,limit=1]`;
const cow = only("cow"), zombie = only("zombie"), wolf = only("wolf"), arrow = only("arrow");
const summon = (type: string, x: number, nbt = "") => `summon ${type} ${x} -60 8 {Tags:["mob"]${nbt}}`;
const still = ",NoAI:1b", aCow = summon("cow", 8, still), aZombie = summon("zombie", 12, still);
const hit = (victim: string, by: string, amount: number) => `damage ${victim} ${amount} ${by === bot || by === peer ? "player" : "mob"}_attack by ${by}`;
const plain = (victim: string, amount: number, type = "generic") => `damage ${victim} ${amount} minecraft:${type}`;
const resist = (victim: string, level = 2) => `effect give ${victim} resistance 1000 ${level - 1}`, absorb = (victim: string) => `effect give ${victim} absorption 1000 0`;
const wear = (enchanted = "") => ["head:helmet", "chest:chestplate", "legs:leggings", "feet:boots"].map(pair => {
  const [slot, piece] = pair.split(":");
  return `item replace entity ${bot} armor.${slot} with diamond_${piece}${enchanted}`;
});

/** Commands of one function, ticks to wait, or what the test does from outside the functions. */
export type DamageStep = string[] | number | "melee" | "melee_peer" | "harm";
export const damageTrials: Record<string, {setup?: string[]; steps: DamageStep[]}> = {
  plain: {steps: [[plain(bot, 5)]]},
  fraction: {steps: [[plain(bot, 1.26)]]},
  /** The float 0.35 is a little less, but ten times it is 3.5. */
  float: {steps: [[plain(bot, 0.35)]]},
  tiny: {steps: [[plain(bot, 0.04)]]},
  mob: {setup: [aZombie], steps: [[hit(bot, zombie, 5)]]},
  armor: {setup: wear(), steps: [[hit(bot, peer, 10)]]},
  cooldown: {steps: [[plain(bot, 5), plain(bot, 8)]]},
  twice: {steps: [[plain(bot, 5)], 15, [plain(bot, 3)]]},
  generic_kill: {setup: [resist(bot)], steps: [[plain(bot, 5, "generic_kill")]]},
  void_creative: {setup: [`gamemode creative ${bot}`], steps: [[plain(bot, 5, "out_of_world")]]},
  creative: {setup: [`gamemode creative ${bot}`], steps: [[plain(bot, 5)]]},
  resist: {setup: [resist(bot)], steps: [[plain(bot, 10)]]},
  resist_cooldown: {setup: [resist(bot)], steps: [[plain(bot, 5), plain(bot, 8)]]},
  resist_full: {setup: [resist(bot, 5)], steps: [[plain(bot, 10)]]},
  resist_full_mob: {setup: [resist(bot, 5), aZombie, ...wear()], steps: [[hit(bot, zombie, 10)]]},
  resist_starve: {setup: [resist(bot)], steps: [[plain(bot, 5, "starve")]]},
  resist_armor: {setup: [resist(bot), ...wear()], steps: [[hit(bot, peer, 10)]]},
  protection: {setup: wear('[enchantments={"minecraft:protection":2}]'), steps: [[hit(bot, peer, 10)]]},
  resist_protection: {setup: [resist(bot), ...wear('[enchantments={"minecraft:protection":2}]')], steps: [[hit(bot, peer, 10)]]},
  absorb: {setup: [absorb(bot)], steps: [[plain(bot, 10)]]},
  absorb_all: {setup: [absorb(bot)], steps: [[plain(bot, 3)]]},
  absorb_twice: {setup: [absorb(bot)], steps: [[plain(bot, 3)], 15, [plain(bot, 3)]]},
  absorb_resist: {setup: [absorb(bot), resist(bot)], steps: [[plain(bot, 10)]]},
  cow: {setup: [aCow], steps: [[hit(cow, bot, 3)]]},
  cow_resist: {setup: [aCow, resist(cow)], steps: [[hit(cow, bot, 5)]]},
  cow_resist_full: {setup: [aCow, resist(cow, 5)], steps: [[hit(cow, bot, 5)]]},
  cow_absorb: {setup: [aCow, absorb(cow)], steps: [[hit(cow, bot, 7)]]},
  cow_both: {setup: [aCow, absorb(cow), resist(cow)], steps: [[hit(cow, bot, 10)]]},
  cow_lethal: {setup: [aCow, absorb(cow), resist(cow)], steps: [[hit(cow, bot, 1000)]]},
  cow_nobody: {setup: [aCow, absorb(cow), resist(cow)], steps: [[plain(cow, 10)]]},
  cow_arrow: {setup: [aCow, absorb(cow), resist(cow), summon("arrow", 12, ",NoGravity:1b")], steps: [[`damage ${cow} 10 minecraft:arrow by ${arrow} from ${bot}`]]},
  cow_wolf: {setup: [aCow, absorb(cow), resist(cow), summon("wolf", 12, still), `data modify entity ${wolf} Owner set from entity ${bot} UUID`], steps: [[hit(cow, wolf, 10)]]},
  pvp: {steps: [[hit(peer, bot, 5)]]},
  pvp_both: {setup: [absorb(peer), resist(peer)], steps: [[hit(peer, bot, 10)]]},
  self: {setup: [absorb(bot), resist(bot)], steps: [[hit(bot, bot, 10)]]},
  melee: {setup: [aCow], steps: ["melee"]},
  melee_resist: {setup: [aCow, resist(cow)], steps: ["melee"]},
  melee_resist_full: {setup: [aCow, resist(cow, 5)], steps: ["melee"]},
  melee_absorb: {setup: [aCow, absorb(cow)], steps: ["melee"]},
  /** Less health than the hit takes. */
  melee_lethal: {setup: [aCow], steps: [[`data merge entity ${cow} {Health:0.5f}`], "melee"]},
  melee_cooldown: {setup: [aCow], steps: ["melee", 1, "melee"]},
  melee_after: {setup: [aCow], steps: [[plain(cow, 0.5)], "melee"]},
  melee_stand: {setup: [summon("armor_stand", 8)], steps: ["melee"]},
  melee_pvp: {steps: ["melee_peer"]},
  melee_pvp_resist: {setup: [resist(peer)], steps: ["melee_peer"]},
  melee_pvp_resist_full: {setup: [resist(peer, 5)], steps: ["melee_peer"]},
  melee_pvp_absorb: {setup: [absorb(peer)], steps: ["melee_peer"]},
  harm: {steps: ["harm"]},
  harm_resist: {setup: [resist(bot)], steps: ["harm"]},
  harm_resist_full: {setup: [resist(bot, 5)], steps: ["harm"]},
  harm_both: {setup: [absorb(bot), resist(bot)], steps: ["harm"]},
  harm_protection: {setup: [resist(bot), ...wear('[enchantments={"minecraft:protection":2}]')], steps: ["harm"]},
  // After a respawn the Java client is shown no more entities, so nothing may follow that needs one.
  lethal: {steps: [[plain(bot, 100)]]},
  kill: {steps: [[`kill ${bot}`]]},
  kill_absorb: {setup: [absorb(bot)], steps: [[`kill ${bot}`]]},
  resist_lethal: {setup: [resist(bot)], steps: [[plain(bot, 100)]]},
  absorb_lethal: {setup: [absorb(bot)], steps: [[plain(bot, 100)]]},
};

/** What the line after the step's commands reads. */
const see = holders.flatMap(holder => names.map(name => `scoreboard players operation ${holder} next_${name} = ${holder} ${name}`));
export const functions: Record<string, string[]> = {
  "probe:init": names.flatMap(name => [`scoreboard objectives add ${name} minecraft.custom:minecraft.${name}`, `scoreboard objectives add next_${name} dummy`]),
  "probe:reset": [`kill @e[tag=mob]`, ...holders.flatMap(holder => [`effect clear ${holder}`, `clear ${holder}`, `gamemode survival ${holder}`, `effect give ${holder} instant_health 1 10`])],
  "probe:zero": holders.flatMap(holder => names.flatMap(name => [`scoreboard players set ${holder} ${name} 0`, `scoreboard players set ${holder} next_${name} 0`])),
};
for (const [name, {setup = [], steps}] of Object.entries(damageTrials)) {
  functions[`probe:${name}_setup`] = setup;
  steps.forEach((step, index) => { if (Array.isArray(step)) functions[`probe:${name}_${index}`] = [...step, ...see]; });
}
