import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";
import { vanillaDefinitions } from "../molang-detect/vanilla.ts";
import { nameOf, pairs, size, standIns, type Vec } from "./layout.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** `at`: from the vehicle, or with a stack from the one below. */
export type Look = {at: Vec; yaw: number; on: boolean | "unreadable"} | null;
type Moment = "seated" | "next" | "settled" | "moved" | "movedNext" | "movedLater" | "restarted" | "killed" | "killedNext" | "killedLater";
export interface Held { before: number; after: number; travel: number; seated?: boolean }
export type Row = {name: number; part: "first" | "second" | "held"; added?: (boolean | string)[]; watch?: {drift: number[]; travel: number}; held?: Held} & {[moment in Moment]?: Look[]};
export interface HeldPair { vehicle: string; rider: string; how: "every tick" | "seat entity"; height: number }
/** Where Java seats the riders (results.java.json). */
const heights: Record<string, number> = {armor_stand: 1.975, pig: 0.869, zombie: 2.013, villager: 1.95, bat: 0.9, cod: 0.3};
export const held: HeldPair[] = Object.entries(heights).flatMap(([vehicle, height]) =>
  [["text_display", "every tick"], ["interaction", "every tick"], ["shulker", "every tick"], ["shulker", "seat entity"]].map(([rider, how]) => ({vehicle, rider, how, height}) as HeldPair));

/** What the vehicles and riders are in Bedrock. */
export type Variant = "product" | "seats";
const seat = (height = 0) => ({seat_count: 4, family_types: ["je2be_rider", "shulker"], seats: Array.from({length: 4}, () => ({position: [0, height, 0], min_rider_count: 0, max_rider_count: 4}))});

/**
 * `product`: the pack that the converter writes. `seats`: every stand-in, the armor stand, and copies of the vanilla villager,
 * bat and cod have a seat for these riders at Java's height, and the stand-ins belong to `baby_undead`, the family that the vanilla seats of the pig and the zombie take.
 */
function change(pack: string): void {
  const edit = (name: string, change: (components: any) => void, from?: any) => {
    const file = join(pack, "entities", `${name}.json`), definition = from ?? JSON.parse(readFileSync(file, "utf8"));
    change(definition["minecraft:entity"].components);
    writeFileSync(file, JSON.stringify(definition));
  };
  for (const name of standIns) edit(name, components => { components["minecraft:rideable"] = seat(); components["minecraft:type_family"] = {family: ["je2be_rider", "baby_undead"]}; });
  edit("armor_stand", components => { components["minecraft:rideable"] = seat(heights.armor_stand); });
  for (const name of ["villager_v2", "bat", "cod"]) edit(name, components => { components["minecraft:rideable"] = seat(heights[name.replace("_v2", "")]); }, vanillaDefinitions(paths.bedrockServer, `minecraft:${name}`).at(-1)!.definition);
}

export interface BedrockRun { pairs: Record<string, Row>; held: Record<string, Held> }
export async function runBedrock(variant: Variant): Promise<BedrockRun> {
  const root = mkdtempSync(join(tmpdir(), "je2be-ride-"));
  let bds: BedrockServer | undefined;
  try {
    writeInitPack(root);
    const pack = join(root, "behavior_packs/je2be_init");
    if (variant === "seats") change(pack);
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), allowOverwrite: true, bundle: true, format: "esm", external: ["@minecraft/server"], define: {HELD: JSON.stringify(variant === "product" ? held : [])}, logLevel: "silent"});
    bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: [0, 0, size.x - 1, size.z - 1]});
    const rows: Row[] = [];
    for (const step of ["first", "second"]) {
      if (step === "second") bds = await bds.restart();
      const from = bds.log.length;
      bds.console(`scriptevent probe:ride ${step}`);
      await bds.waitForLog(line => /RIDE_(DONE|ERROR)/.test(line), 60_000, `ride ${step}`);
      const error = bds.log.find(line => line.includes("RIDE_ERROR"));
      if (error) throw Error(error);
      rows.push(...jsonLines<Row>(bds.log, "RIDE", from));
    }
    if (process.env.RIDE_RAW) writeFileSync(`${process.env.RIDE_RAW}.${variant}.json`, JSON.stringify(rows));
    const merged = Object.fromEntries(pairs.map((pair, n) => [nameOf(pair), Object.assign({}, ...rows.filter(row => row.part !== "held" && row.name === n)) as Row]));
    return {pairs: merged, held: Object.fromEntries(rows.filter(row => row.part === "held").map(row => { const {vehicle, rider, how} = held[row.name]!; return [`${vehicle} < ${rider}, ${how}`, row.held!]; }))};
  } finally {
    await bds?.stop();
    rmSync(root, {recursive: true, force: true});
  }
}
