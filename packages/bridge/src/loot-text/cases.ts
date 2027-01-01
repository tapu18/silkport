import { isEarlierJavaRelease } from "@je2be/core";
import type { Scenario } from "../scenario/types.ts";

// When and for whom Java resolves the texts that `set_name` and `set_lore` give an item (#1846).

type Text = unknown;
interface Modifier { function: "set_name" | "set_lore"; [field: string]: unknown }
export interface Case {
  modifiers: Modifier[];
  /** Who runs `loot`: the entity `self` away from its own position, or the server itself. */
  executor?: "self" | "server";
  /** Java versions from 1.20.5 only. */
  since1_20_5?: true;
}

export const loreMode = { replace: true, mode: "replace_all" };
const name = (text: Text, rest: object = { entity: "this" }): Modifier => ({ function: "set_name", name: text, ...rest });
const lore = (lines: Text[], rest: object = { entity: "this" }): Modifier => ({ function: "set_lore", lore: lines, ...loreMode, ...rest });
const stored = (path: string, rest: object = {}): Text => ({ nbt: path, storage: "probe:s", ...rest });
const score = (holder: string, objective = "n"): Text => ({ score: { name: holder, objective } });

const texts: Record<string, Text> = {
  digits: [stored("code[0]"), stored("code[1]")],
  after_text: ["No. ", stored("code[0]")],
  string: stored("word"),
  list: stored("code"),
  each: stored("code[]"),
  separator: stored("code[]", { separator: { text: "-", color: "red" } }),
  compound: stored("both"),
  color: stored("code[0]", { color: "red", italic: false }),
  interpret: stored("json", { interpret: true }),
  no_path: ["[", stored("none"), "]"],
  no_storage: ["[", { nbt: "a", storage: "probe:none" }, "]"],
  in_extra: { text: "a", extra: [stored("code[0]")] },
  in_with: { translate: "%s!", with: [stored("code[1]")] },
  score_fake: score("#fake"),
  score_self: score("@s"),
  score_star: score("*"),
  score_unset: ["[", score("#unset"), "]"],
  score_two: score("@e[tag=near]"),
  selector_self: { selector: "@s" },
  selector_none: ["[", { selector: "@e[tag=none]" }, "]"],
  selector_nearest: { selector: "@e[tag=near,sort=nearest,limit=1]" },
  selector_two: { selector: "@e[tag=near,sort=nearest]" },
  entity_self: { nbt: "Tags[0]", entity: "@s" },
  entity_nearest: { nbt: "Tags[]", entity: "@e[tag=near,sort=nearest,limit=1]" },
  block_relative: { nbt: "Items[0].id", block: "~1 ~ ~" },
  block_absolute: { nbt: "Items[0].id", block: "41 -60 40" },
};

export const cases: Record<string, Case> = Object.fromEntries([
  ...Object.entries(texts).flatMap(([id, text]): [string, Case][] => [
    [`name_${id}`, { modifiers: [name(text)] }],
    [`lore_${id}`, { modifiers: [lore([text, "end"])] }],
  ]),
  // Without `entity`, for one this command does not have, and without an executor.
  ...["digits", "score_fake", "selector_self"].flatMap((id): [string, Case][] => [
    [`name_no_entity_${id}`, { modifiers: [name(texts[id], {})] }],
    [`lore_no_entity_${id}`, { modifiers: [lore([texts[id]], {})] }],
    [`name_killer_${id}`, { modifiers: [name(texts[id], { entity: "killer" })] }],
    [`name_server_${id}`, { modifiers: [name(texts[id])], executor: "server" }],
    [`lore_server_${id}`, { modifiers: [lore([texts[id]])], executor: "server" }],
  ]),
  ["item_name", { modifiers: [name(texts.digits, { entity: "this", target: "item_name" })], since1_20_5: true }],
  // The second one is resolved apart from the first.
  ["name_then_lore", { modifiers: [name(texts.color), lore([texts.string]), lore([texts.score_self], { entity: "this", replace: false, mode: "append" })] }],
  ["name_twice", { modifiers: [name("before"), name(texts.score_two)] }],
]);

export const setup: string[] = [
  "scoreboard objectives add n dummy",
  "scoreboard players set #fake n 3",
  "setblock 10 -60 10 chest",
  `setblock 21 -60 20 barrel`, "item replace block 21 -60 20 container.0 with stone",
  `setblock 41 -60 40 barrel`, "item replace block 41 -60 40 container.0 with dirt",
  "summon armor_stand 20.5 -60 20.5 {Tags:[self],CustomName:NAME(Me)}",
  "summon armor_stand 22.5 -60 20.5 {Tags:[near],CustomName:NAME(BySelf)}",
  "summon armor_stand 42.5 -60 40.5 {Tags:[near],CustomName:NAME(ByRun)}",
  "tag @e[tag=near,sort=nearest,limit=1,x=22,y=-60,z=20] add by_self",
  "scoreboard players set @e[tag=self] n 7",
  "data modify storage probe:s code set value [1,2]",
  `data modify storage probe:s word set value "ab c"`,
  `data modify storage probe:s both set value {a:1b,b:"x"}`,
];

/** The same cases in the fields of a version. */
export function datapack(version: string): NonNullable<Scenario["datapack"]> {
  const legacy = version === "1.20.4", modern = !isEarlierJavaRelease(version, "26.3");
  // Java 26.4 loads no function with a table that names the killer, which `loot` does not have (#994).
  const named = isEarlierJavaRelease(version, "26.4");
  const chosen = Object.entries(cases).filter(([, { since1_20_5, modifiers }]) => (!legacy || !since1_20_5) && (named || !modifiers.some(({ entity }) => entity === "killer")));
  const modifier = ({ function: type, ...rest }: Modifier) => {
    const fields: Record<string, unknown> = { ...rest };
    if (legacy) delete fields.mode;
    else delete fields.replace;
    // The name of the killer in 26.3, which does not load the old one.
    if (modern && fields.entity === "killer") fields.entity = "attacker";
    return modern ? { type: `minecraft:${type}`, ...fields } : { function: `minecraft:${type}`, ...fields };
  };
  const loot = (id: string, executor: Case["executor"] = "self") =>
    `execute ${executor === "self" ? "as @e[tag=self,limit=1] positioned 40.5 -60 40.5" : "positioned 40.5 -60 40.5"} run loot replace block 10 -60 10 container.0 1 loot probe:${id}`;
  return {
    lootTables: Object.fromEntries(chosen.map(([id, { modifiers }]) => [`probe:${id}`,
      { pools: [{ rolls: 1, entries: [{ type: "minecraft:item", name: "minecraft:paper", [modern ? "modifier" : "functions"]: modifiers.map(modifier) }] }] }])),
    functions: {
      "probe:run": [
        ...chosen.flatMap(([id, { executor }]) => [loot(id, executor), `data modify storage probe:out ${id} set from block 10 -60 10 Items[0]`]),
        // The value is read when the item is made.
        loot("name_digits"),
        "data modify storage probe:s code set value [8,9]",
        "data modify storage probe:out before_change set from block 10 -60 10 Items[0]",
        loot("name_digits"),
        "data modify storage probe:out after_change set from block 10 -60 10 Items[0]",
        "data modify storage probe:s code set value [1,2]",
      ],
    },
  };
}
