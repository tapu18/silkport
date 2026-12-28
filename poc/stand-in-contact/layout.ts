// #1768: how Java's markers, displays, interactions, item frames, mannequins and armor stands take part in the world.
// Both editions run the same functions. The grid has a column for each kind and a row for each kind of contact.
export type Vec = [number, number, number];
interface Kind { type: string; nbt?: string }
const frame = "Facing:1b";
export const standIns: Record<string, Kind> = {
  marker: {type: "marker"}, interaction: {type: "interaction"},
  block_display: {type: "block_display"}, text_display: {type: "text_display"}, item_display: {type: "item_display"},
  item_frame: {type: "item_frame", nbt: frame}, glow_item_frame: {type: "glow_item_frame", nbt: frame},
  mannequin: {type: "mannequin"}, mannequin_fixed: {type: "mannequin", nbt: "immovable:1b,Invulnerable:1b"}, armor_stand: {type: "armor_stand"},
};
/** `nothing` shows what happens without an entity, and the pig what happens to an ordinary one. */
export const kinds: Record<string, Kind | undefined> = {...standIns, pig: {type: "pig"}, nothing: undefined};
const names = Object.keys(kinds);

/** A block that shows the contact for some ticks. Java's block, the state it has without a contact, and the same for Bedrock. */
export interface Watch { tag: string; at: Vec; java: string; idle: string; bedrock: {type?: string; not?: string; state?: string; idle?: string | number | boolean} }
export const watches: Watch[] = [];
const lamp = (tag: string, at: Vec): void => { watches.push({tag, at, java: "redstone_lamp", idle: "[lit=false]", bedrock: {type: "minecraft:lit_redstone_lamp"}}); };

/** Where each tagged entity was summoned. */
export const starts: Record<string, Vec> = {};
export const functions: Record<string, string[]> = {};
const add = (name: string, ...lines: string[]) => { (functions[`p:${name}`] ??= []).push(...lines); };
const fix = (n: number) => Number(n.toFixed(3));
function summon(fn: string, name: string, tag: string, [x, y, z]: Vec, nbt = ""): void {
  const kind = kinds[name];
  if (!kind) return;
  starts[tag] = [fix(x), fix(y), fix(z)];
  add(fn, `summon ${kind.type} ${starts[tag].join(" ")} {Tags:["${tag}"]${[kind.nbt, nbt].filter(Boolean).map(part => `,${part}`).join("")}}`);
  // A pig that does not walk by itself, but still can be moved.
  if (name === "pig") add(fn, `effect give @e[tag=${tag}] slowness infinite 255 true`);
}

// ---- grid ----
interface Cell { block(dx: number, dy: number, dz: number, block: string): string; fill(a: Vec, b: Vec, block: string, mode?: string): string; at(dx: number, dy: number, dz: number): Vec; tag: string }
interface Row { blocks?(c: Cell): string[]; entity?: Vec; /** Where the row teleports the entity. */ to?: Vec; /** For the controls that fall. */ nbt?: string; act?(c: Cell): string[]; watch?(c: Cell): void; other?: [type: string, at: Vec, nbt?: string] }
const drop = (type: string, nbt?: string): Row => ({
  blocks: c => [c.block(0, 0, 0, "target"), c.block(1, 0, 0, "redstone_lamp")], entity: [0.5, 1, 0.5],
  act: c => [`summon ${type} ${c.at(0.5, 5, 0.5).join(" ")}${nbt ? ` ${nbt}` : ""}`], watch: c => lamp(c.tag, c.at(1, 0, 0)),
});
const inside = (block: string, ground?: string): Row => ({blocks: c => [...(ground ? [c.block(0, -1, 0, ground)] : []), c.block(0, 0, 0, block)]});
export const rows: Record<string, Row> = {
  idle: {},
  piston: {blocks: c => [c.block(-2, 0, 0, "piston[facing=east]")], entity: [-0.5, 0, 0.5], act: c => [c.block(-3, 0, 0, "redstone_block")]},
  piston_stone: {blocks: c => [c.block(-2, 0, 0, "piston[facing=east]"), c.block(-1, 0, 0, "stone")], act: c => [c.block(-3, 0, 0, "redstone_block")]},
  piston_slime: {blocks: c => [c.block(-2, 0, 0, "piston[facing=east]"), c.block(-1, 0, 0, "slime_block")], act: c => [c.block(-3, 0, 0, "redstone_block")]},
  piston_up: {blocks: c => [c.block(0, 0, 0, "piston[facing=up]")], entity: [0.5, 1, 0.5], act: c => [c.block(-1, 0, 0, "redstone_block")]},
  water: {blocks: c => [c.fill([-3, 0, -1], [4, 0, 1], "stone"), c.fill([-2, 0, 0], [3, 0, 0], "air")], act: c => [c.block(-2, 0, 0, "water")]},
  bubbles: {blocks: c => [c.fill([-1, 0, -1], [1, 3, 1], "stone"), c.fill([0, 0, 0], [0, 3, 0], "air"), c.block(0, -1, 0, "soul_sand")], act: c => [c.fill([0, 0, 0], [0, 3, 0], "water")]},
  minecart: {
    blocks: c => [...[-2, 0, 2].map(dx => c.block(dx, -1, 0, "redstone_block")), c.block(-3, 0, 0, "stone"), c.block(3, 0, 0, "stone"), ...[-2, -1, 0, 1, 2].map(dx => c.block(dx, 0, 0, "powered_rail[shape=east_west]"))],
    entity: [1.5, 0, 0.5], act: c => [`summon minecart ${c.at(-1.5, 0.1, 0.5).join(" ")}`],
  },
  boat: {act: c => [`summon oak_boat ${c.at(0.8, 0, 0.5).join(" ")}`]},
  sand: {act: c => [c.block(0, 4, 0, "sand")]},
  anvil: {act: c => [c.block(0, 4, 0, "anvil")]},
  fire: inside("fire", "netherrack"),
  campfire: inside("campfire[lit=true]"),
  lava: {blocks: c => [c.fill([-1, 0, -1], [1, 1, 1], "stone"), c.block(0, 1, 0, "air"), c.block(0, 0, 0, "lava")], entity: [0.5, 0.1, 0.5]},
  stone: {blocks: c => [c.fill([-1, 0, -1], [1, 2, 1], "stone")], entity: [0.5, 0.5, 0.5]},
  cactus: inside("cactus", "sand"),
  wither_rose: inside("wither_rose", "soul_sand"),
  berries: {...inside("sweet_berry_bush[age=3]", "grass_block"), to: [0.6, 0, 0.6]},
  fall: {entity: [0.5, 6, 0.5]},
  // Bedrock cannot summon anything below the world.
  void: {to: [0.5, -40, 0.5]},
  nether_portal: {blocks: c => [c.fill([-1, -1, 0], [2, 3, 0], "obsidian"), c.fill([0, 0, 0], [1, 2, 0], "nether_portal[axis=x]")],
    entity: [0.5, 0, 2.5], to: [0.5, 0, 0.5]},
  end_portal: inside("end_portal"),
  end_gateway: inside("end_gateway"),
  dripleaf: {...inside("big_dripleaf[tilt=none]", "clay"), entity: [0.5, 0.9375, 0.5],
    watch: c => { watches.push({tag: c.tag, at: c.at(0, 0, 0), java: "big_dripleaf", idle: "[tilt=none]", bedrock: {state: "big_dripleaf_tilt", idle: "none"}}); }},
  ore: {blocks: c => [c.block(0, -1, 0, "redstone_ore[lit=false]")], to: [0.6, 0, 0.6],
    watch: c => { watches.push({tag: c.tag, at: c.at(0, -1, 0), java: "redstone_ore", idle: "[lit=false]", bedrock: {type: "minecraft:lit_redstone_ore"}}); }},
  detector_rail: {...inside("detector_rail[powered=false]"),
    watch: c => { watches.push({tag: c.tag, at: c.at(0, 0, 0), java: "detector_rail", idle: "[powered=false]", bedrock: {state: "rail_data_bit", idle: false}}); }},
  pig: {other: ["pig", [0.7, 0, 0.5]]},
  arrow: drop("arrow"), snowball: drop("snowball"), potion: drop("splash_potion"),
  // Its burst presses a button near it, but does not light a target. The entity is out of the button's reach.
  wind_charge: {blocks: c => [c.block(0, 0, 0, "stone_button[face=floor,facing=north]")], entity: [0.5, 4, 0.5], nbt: "NoGravity:1b",
    act: c => [`summon wind_charge ${c.at(0.5, 7, 0.5).join(" ")} {Motion:[0.0,-0.5,0.0]}`],
    watch: c => { watches.push({tag: c.tag, at: c.at(0, 0, 0), java: "stone_button", idle: "[powered=false]", bedrock: {state: "button_pressed_bit", idle: false}}); }},
};
export const GRID = [0, 0, 95, 143] as const, GRID2 = [0, 144, 95, 271] as const, YARD = [112, 0, 207, 143] as const;
for (const area of [GRID, GRID2, YARD]) add("floor", `fill ${area[0]} -61 ${area[1]} ${area[2]} -61 ${area[3]} obsidian`);
Object.entries(rows).forEach(([row, {blocks, entity, nbt, to, act, watch, other}], j) => names.forEach((name, i) => {
  const x = 3 + 8 * i, z = 3 + 8 * j, at = (dx: number, dy: number, dz: number): Vec => [fix(x + dx), fix(dy - 60), fix(z + dz)];
  const c: Cell = {tag: `${row}.${name}`, at, block: (dx, dy, dz, block) => `setblock ${at(dx, dy, dz).join(" ")} ${block}`,
    fill: (a, b, block, mode = "") => `fill ${at(...a).join(" ")} ${at(...b).join(" ")} ${block} ${mode}`.trim()};
  add("grid_blocks", ...(blocks?.(c) ?? []));
  summon("grid_entities", name, c.tag, at(...(entity ?? [0.5, 0, 0.5])), name === "pig" || name === "armor_stand" ? nbt : undefined);
  if (to && kinds[name]) {
    starts[c.tag] = at(...to);
    // The runtime throws for a frame below the world, which would end the whole function.
    add(row === "void" && name.endsWith("item_frame") ? `void_${name}` : "grid_act", `tp @e[tag=${c.tag}] ${starts[c.tag]!.join(" ")}`);
  }
  if (other) {
    const tag = `${row}_other.${name}`;
    starts[tag] = at(...other[1]);
    add("grid_act", `summon ${other[0]} ${starts[tag].join(" ")} {Tags:["${tag}"]}`, `effect give @e[tag=${tag}] slowness infinite 255 true`);
  }
  // Java's gateway needs an exit. Bedrock has no command for it.
  if (row === "end_gateway") add("java_gateways", `data merge block ${at(0, 0, 0).join(" ")} {exit_portal:[I;${x},-60,${z + 4}],ExactTeleport:1b}`);
  add("grid_act", ...(act?.(c) ?? []));
  watch?.(c);
}));

/** Bedrock has no converted form of these, so its test uses its own commands or a script. */
const cellAt = (row: string, dx: number, dy: number, dz: number) => names.map((_, i): string => `${3 + 8 * i + dx} ${dy - 60} ${3 + 8 * Object.keys(rows).indexOf(row) + dz}`);
export const native: Record<"before" | "after", [dimension: string, command: string][]> = {
  before: [
    // Mobs go to a portal that is there. x and z are an eighth of the overworld's.
    ["nether", "fill 2 58 16 10 66 24 air"], ["nether", "fill 4 59 20 7 63 20 obsidian"], ["nether", "setblock 5 60 20 fire"],
    ...names.flatMap((_, i): [string, string][] => {
      const [from, to] = [cellAt("nether_portal", 0, 0, 0)[i]!, cellAt("nether_portal", 1, 2, 0)[i]!];
      return [["overworld", `fill ${from} ${to} air`], ["overworld", `setblock ${from} fire`]];
    }),
  ],
  // Water that a script places does not flow.
  after: cellAt("water", -2, 0, 0).flatMap((at): [string, string][] => [["overworld", `setblock ${at} air`], ["overworld", `setblock ${at} flowing_water`]]),
};
/** Commands have no name for the gateway. */
export const gateways = cellAt("end_gateway", 0, 0, 0).map(at => at.split(" ").map(Number) as Vec);
export const windCharges = cellAt("wind_charge", 0.5, 7, 0.5).map(at => at.split(" ").map(Number) as Vec);

// ---- sculk sensors, out of each other's reach ----
export const sculkPhases = ["summon", "tp", "still", "kill"] as const;
names.forEach((name, i) => {
  const x = 122 + 20 * (i % 4), z = 10 + 20 * Math.floor(i / 4), tag = `sculk.${name}`;
  add("sculk_blocks", `setblock ${x} -60 ${z} sculk_sensor`, `setblock ${x} -60 ${z + 1} redstone_lamp`);
  summon("sculk_summon", name, tag, [x + 2.5, -60, z + 0.5]);
  if (kinds[name]) { add("sculk_tp", `tp @e[tag=${tag}] ${x + 2.5} -60 ${z + 1.5}`); add("sculk_kill", `kill @e[tag=${tag}]`); }
  lamp(tag, [x, -60, z + 1]);
});
add("sculk_still");

// ---- mobs that look for a target, each in a closed box ----
export const mobs: Record<string, string> = {iron_golem: "zombie", snow_golem: "zombie", zombie: "villager", skeleton: "iron_golem", wither: "pig"};
Object.entries(mobs).forEach(([mob, prey], i) => {
  const x = 120 + 18 * i, z = 120;
  add("mobs_box", `fill ${x - 7} -61 ${z - 7} ${x + 7} -54 ${z + 7} obsidian hollow`, `summon ${mob} ${x + 0.5} -60 ${z + 0.5} {Tags:["mob.${mob}"],PersistenceRequired:1b}`);
  Object.keys(standIns).forEach((name, k) => {
    const angle = 2 * Math.PI * k / Object.keys(standIns).length;
    summon("mobs_ring", name, `target_${mob}.${name}`, [x + 0.5 + 4.5 * Math.cos(angle), -60, z + 0.5 + 4.5 * Math.sin(angle)]);
  });
  add("mobs_prey", `summon ${prey} ${x + 4.5} -60 ${z + 4.5} {Tags:["target_${mob}.prey"],PersistenceRequired:1b}`);
});

// ---- a player for each kind, who looks south ----
export const players = names.map((name, i) => ({kind: name, name: `P${i}`, at: [116.5 + 8 * i, -60, 84.5] as Vec}));
const heights: Record<string, number> = {interaction: 1, mannequin: 0, mannequin_fixed: 0, armor_stand: 0, pig: 0.8};
export const lookAt: Record<string, Vec> = {push: [0, 1.62, 5], button: [0, 1.5, 2.4], dig: [0, 1.5, 2], place: [0.42, 0, 1.62], fish: [0, 0.6, 3]};
export const playerPhases = Object.keys(lookAt);
for (const {kind, at: [x, y, z]} of players) {
  const bx = Math.floor(x), bz = Math.floor(z);
  const next = (phase: string, ...lines: string[]) => add(`player_${phase}`, `kill @e[tag=before.${kind}]`, ...lines);
  const put = (phase: string, at: Vec, nbt?: string) => { summon(`player_${phase}`, kind, `${phase}.${kind}`, at, nbt); };
  put("push", [x + 0.2, y, z]);
  next("button", `kill @e[tag=push.${kind}]`, `setblock ${bx} -59 ${bz + 3} stone`, `setblock ${bx} -59 ${bz + 2} stone_button[face=wall,facing=north]`);
  put("button", [x, y + (heights[kind] ?? 1.55), z + 1.2], kind === "pig" ? "NoGravity:1b" : undefined);
  watches.push({tag: `button.${kind}`, at: [bx, -59, bz + 2], java: "stone_button", idle: "[powered=false]", bedrock: {state: "button_pressed_bit", idle: false}});
  next("dig", `kill @e[tag=button.${kind}]`, `setblock ${bx} -59 ${bz + 2} slime_block`);
  put("dig", [x, y + (heights[kind] ?? 1.55), z + 1], kind === "pig" ? "NoGravity:1b" : undefined);
  next("place", `kill @e[tag=dig.${kind}]`, `fill ${bx} -59 ${bz + 2} ${bx} -59 ${bz + 3} air`);
  // An interaction of the usual size hides the whole floor of its block from a Java player.
  put("place", [x, y, z + 2], kind === "interaction" ? "width:0.4f,height:0.4f" : undefined);
  next("fish", `kill @e[tag=place.${kind}]`, `setblock ${bx} -60 ${bz + 2} air`);
  put("fish", [x, y, z + 3]);
}
/** The block that is gone after digging, and the one that is there after placing. */
export const playerBlock = (phase: "dig" | "place", [x,, z]: Vec): Vec => [Math.floor(x), phase === "dig" ? -59 : -60, Math.floor(z) + 2];

/** The same timeline runs in both editions: ticks after the start, and what runs then. */
export const timeline: [tick: number, step: string][] = [
  [0, "run floor"], [10, "run grid_blocks"], [10, "run sculk_blocks"], [10, "run mobs_box"], [20, "java java_gateways"], [30, "run grid_entities"], [60, "clear"], [50, "native before"], [60, "run grid_act"], [61, "native after"], [61, "run void_item_frame"], [61, "run void_glow_item_frame"],
  ...sculkPhases.flatMap((phase, i): [number, string][] => [[80 + 60 * i, "clear_sculk"], [81 + 60 * i, `run sculk_${phase}`], [138 + 60 * i, `sculk ${phase}`]]),
  [260, "see grid"], [320, "run mobs_ring"], [325, "hunt"], [560, "run mobs_prey"], [760, "hunted"],
  ...playerPhases.flatMap((phase, i): [number, string][] => [[330 + 70 * i, `run player_${phase}`], [331 + 70 * i, `hold ${phase}`], [340 + 70 * i, `look ${phase}`], ...(phase === "push" ? [] : [[345 + 70 * i, `do ${phase}`] as [number, string]]),
    ...(phase === "fish" ? [[370 + 70 * i, "do fish"] as [number, string]] : []), [390 + 70 * i, `see ${phase}`]]),
  [830, "see idle"], [830, "end"],
];
timeline.sort((a, b) => a[0] - b[0]);
/** What an entity is like: its place, or the dimension that it went to, and null when it is gone. */
export interface Seen { at: Vec; dimension?: string; health?: number; burning?: true; riding?: true; moving?: true }
export interface Run {
  /** `<phase or row>.<kind>` */
  entities: Record<string, Seen | null>;
  /** Watched blocks that changed. */
  changed: string[];
  sculk: Record<string, string[]>;
  /** What each mob targeted, in this order. */
  hunted: Record<string, string[]>;
  players: Record<string, {moved: Record<string, Vec>; done: string[]}>;
  /** Bedrock only: who a projectile or a player hit, and what an API answered. */
  notes: string[];
}
