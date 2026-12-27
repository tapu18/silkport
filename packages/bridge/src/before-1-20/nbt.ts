import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nbtToPlain, parseSnbt } from "@je2be/core";
import type { JavaServer } from "../java.ts";

/** Fields that depend on chance or on what is around, or that the summon wrote. `Items` is what a hopper minecart picks up. */
const ignored = new Set(["UUID", "Pos", "Motion", "Rotation", "Attributes", "Brain", "Tags", "NoGravity", "NoAI", "LeftOwner", "HandItems", "TransferCooldown", "listener", "Items"]);

/** `path:type` of every value, with a list as `[]`. */
function shape(value: unknown, path = ""): string[] {
  const children = Array.isArray(value) ? value.map(one => shape(one, `${path}[]`))
    : value && typeof value === "object" ? Object.entries(value).filter(([key]) => path || !ignored.has(key)).map(([key, one]) => shape(one, `${path}/${key}`)) : undefined;
  if (!children) return [`${path}:${typeof value}`];
  return children.length ? [...new Set(children.flat())].sort() : [`${path}:empty`];
}

/** Colored copies and the wood kinds save the same fields. */
const sample = /^(?!.*(?:_wall_|_wall$|(?:orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)_(?:bed|banner|shulker_box|wall_banner)|(?:spruce|birch|acacia|jungle|dark_oak|mangrove|crimson|warped|bamboo|cherry)_(?:hanging_)?sign))/;

/** The fields each entity and block entity saves right after `summon` or `setblock`. */
export async function savedFields(java: JavaServer, reports: string): Promise<Record<string, string[]>> {
  const names = (file: string, pick: (report: Record<string, never>) => object) => Object.keys(pick(JSON.parse(readFileSync(join(reports, file), "utf8")) as Record<string, never>)).sort();
  const read = async (command: string) => {
    const answer = await java.exec(command), from = answer.indexOf("data: ");
    return from < 0 ? undefined : shape(nbtToPlain(parseSnbt(answer.slice(from + 6).trim())));
  };
  const result: Record<string, string[]> = {};
  for (const id of names("registries.json", report => (report["minecraft:entity_type"] as unknown as { entries: object }).entries)) {
    // These go at once without a time. TNT reads `Fuse` or `fuse`, depending on the version.
    const time = id === "minecraft:area_effect_cloud" ? ",Duration:1000,Radius:1f" : id === "minecraft:tnt" ? ",Fuse:1000s,fuse:1000s" : "";
    if (!(await java.exec(`summon ${id} 8 20 8 {Tags:["n"],NoGravity:1b,NoAI:1b${time}}`)).startsWith("Summoned")) continue;
    const fields = await read("data get entity @e[tag=n,limit=1]");
    if (fields) result[id] = fields;
    for (const command of ["kill @e[tag=n]", "tag @e[tag=n] remove n"]) await java.exec(command);
  }
  for (const id of names("blocks.json", report => report)) {
    if (!sample.test(id)) continue;
    await java.exec("setblock 8 30 8 minecraft:air");
    await java.exec(`setblock 8 30 8 ${id}`);
    const fields = await read("data get block 8 30 8");
    if (fields) result[`block ${id}`] = fields;
  }
  await java.exec("setblock 8 30 8 minecraft:air");
  return result;
}
