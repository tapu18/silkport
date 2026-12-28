import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nbtToPlain, parseSnbt } from "@je2be/core";
import { put } from "../datapack-json-1-20/probe.ts";
import type { JavaServer } from "../java.ts";
import { still } from "./still.ts";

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

type Report = Record<string, { entries: object }>;
const report = (reports: string, file: string) => JSON.parse(readFileSync(join(reports, file), "utf8")) as Report;
const entityTypes = (reports: string) => Object.keys(report(reports, "registries.json")["minecraft:entity_type"]!.entries).sort();
const functionName = (id: string) => id.replace("minecraft:", "fields:");

/** A function per entity type that summons and reads it within a tick: a firework or lit TNT may be gone in the next one. */
export function writeSummons(root: string, reports: string): string {
  const pack = join(root, "fields");
  put(join(pack, "pack.mcmeta"), { pack: { description: "fields", pack_format: 15 } });
  for (const id of entityTypes(reports)) put(join(pack, "data/fields/functions", `${functionName(id).slice("fields:".length)}.mcfunction`), [
    `summon ${id} 8 20 8 {Tags:["n"],NoGravity:1b,NoAI:1b}`,
    "data modify storage fields:read value set from entity @e[tag=n,limit=1]",
    "kill @e[tag=n]", "tag @e[tag=n] remove n", "",
  ].join("\n"));
  return pack;
}

/**
 * The fields each entity and block entity saves right after `summon` or `setblock`. Needs the pack of writeSummons and
 * enterStill: where entities tick, one that meets the end portal goes through it, and the End joins the saved world (#1794).
 */
export async function savedFields(java: JavaServer, reports: string): Promise<Record<string, string[]>> {
  const read = async (command: string) => {
    const answer = await java.exec(command), from = answer.search(/(?:data|contents): /);
    return from < 0 ? undefined : shape(nbtToPlain(parseSnbt(answer.slice(answer.indexOf(": ", from) + 2).trim())));
  };
  const result: Record<string, string[]> = {};
  for (const id of entityTypes(reports)) {
    await java.exec("data remove storage fields:read value");
    // Java does not load the function of a type that cannot be summoned.
    await java.exec(`function ${functionName(id)}`);
    const fields = await read("data get storage fields:read value");
    if (fields) result[id] = fields;
  }
  for (const id of Object.keys(report(reports, "blocks.json")).sort()) {
    if (!sample.test(id)) continue;
    await java.exec(`setblock ${still} minecraft:air`);
    await java.exec(`setblock ${still} ${id}`);
    const fields = await read(`data get block ${still}`);
    if (fields) result[`block ${id}`] = fields;
  }
  await java.exec(`setblock ${still} minecraft:air`);
  return result;
}
