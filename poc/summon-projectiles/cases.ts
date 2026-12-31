/** #1213: the same projectiles in both editions, each in its own lane along x. The floor is stone at y -60. */
export const bedrockIds: Record<string, string> = {
  small_fireball: "small_fireball", dragon_fireball: "dragon_fireball", wither_skull: "wither_skull", breeze_wind_charge: "breeze_wind_charge_projectile", ender_pearl: "ender_pearl",
  eye_of_ender: "eye_of_ender_signal", lingering_potion: "lingering_potion", llama_spit: "llama_spit", fishing_bobber: "fishing_hook", ominous_item_spawner: "ominous_item_spawner", splash_potion: "splash_potion",
};
/** Vanilla definitions that refuse a structure too, so the pack replaces them with a summonable copy. */
export const copied = ["small_fireball", "dragon_fireball", "wither_skull"];
export interface Case { name: string; type: string; y: number; motion?: [number, number, number]; /** A pig that the projectile meets. */ victim?: [number, number, number] }
export const cases: Case[] = Object.keys(bedrockIds).flatMap((type): Case[] => [
  { name: `${type} still`, type, y: -45 },
  { name: `${type} moving`, type, y: -45, motion: [0.2, 0.1, 0] },
  { name: `${type} hit`, type, y: -58.5, motion: [0.5, 0, 0], victim: [3, -59, 0] },
  { name: `${type} wall`, type, y: -58.5, motion: [0.5, 0, 0] },
]);
/** Lanes are 12 blocks apart in z and 24 in x, so that no blast or cloud reaches a neighbor. The wall is 4 blocks ahead. */
export const place = (i: number) => ({ x: 4 + 24 * (i % 4), z: 4 + 12 * Math.floor(i / 4) });
export const samples = [0, 1, 2, 3, 5, 10, 20, 40, 79, 80, 81, 82, 100];
export const last = samples.at(-1)!;
export const area = { x: 99, z: 4 + 12 * Math.ceil(cases.length / 4) };
