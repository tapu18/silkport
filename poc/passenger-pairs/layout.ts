// #2050. The same pairs of vehicle and riders on both editions.

export const riders = ["text_display", "item_display", "block_display", "marker", "interaction", "shulker"];
export const standIns = riders.filter(type => type !== "shulker");
/** One that walks and has a seat in vanilla Bedrock (pig, zombie), one that walks without a seat, one that flies, one that swims. */
export const mobs = ["pig", "zombie", "villager", "bat", "cod"];

/** `riders` sit side by side on the vehicle, or with `stack` each on the one before. */
export interface Pair { vehicle: string; riders: string[]; stack?: true }
const each = (vehicles: string[]): Pair[] => vehicles.flatMap(vehicle => riders.map(rider => ({vehicle, riders: [rider]})));
export const several: Pair[] = [
  {vehicle: "text_display", riders: ["text_display", "item_display"]},
  {vehicle: "item_display", riders: ["shulker", "shulker"]},
  {vehicle: "armor_stand", riders: ["text_display", "shulker"]},
  {vehicle: "villager", riders: ["text_display", "item_display", "shulker"]},
  {vehicle: "text_display", riders: ["text_display", "text_display"], stack: true},
  {vehicle: "armor_stand", riders: ["item_display", "shulker"], stack: true},
  {vehicle: "bat", riders: ["block_display", "text_display", "shulker"], stack: true},
];
/** The minecart is the control: its seat in vanilla Bedrock takes every family. */
export const pairs: Pair[] = [...each(["armor_stand", ...mobs, ...standIns, "minecart"]), ...several];
export const nameOf = ({vehicle, riders, stack}: Pair) => [vehicle, riders.join(stack ? " < " : " + ")].join(" < ");
/** Java only: the places where riders sit on other forms of the vehicle. */
export const forms: Record<string, string> = {small_armor_stand: "Small:1b", marker_armor_stand: "Marker:1b", baby_villager: "Age:-24000", tall_interaction: "width:2f,height:3f"};

/** Glass cells with 4 x 4 x 5 blocks inside, on a stone floor. A cod's cell is full of water. */
export const size = {x: 96, z: 64, floor: 89};
const across = 19;
export const cell = (n: number) => ({x: 2 + (n % across) * 5, y: size.floor + 1, z: 2 + Math.floor(n / across) * 5});
export const start = (n: number) => { const {x, y, z} = cell(n); return {x: x + 0.5, y: y + 1, z: z + 0.5}; };
export const cellCommands = (vehicles: string[]) => {
  const {floor} = size, last = {x: size.x - 1, z: size.z - 1};
  return [`fill 0 ${floor} 0 ${last.x} ${floor} ${last.z} stone`, ...[1, 3, 5].map(y => `fill 0 ${floor + y} 0 ${last.x} ${floor + Math.min(y + 1, 6)} ${last.z} glass`),
    ...vehicles.map((vehicle, n) => { const {x, y, z} = cell(n); return `fill ${x - 1} ${y} ${z - 1} ${x + 2} ${y + 4} ${z + 2} ${vehicle === "cod" ? "water" : "air"}`; })];
};

/** Ticks that each phase waits. */
export const phases = {settle: 20, watch: 100, later: 20, dead: 30};
export type Vec = [number, number, number];
