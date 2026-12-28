import { expect, it } from "vitest";
import { lineShape } from "../packages/runtime-host/src/probe/line-shape.ts";
import { selectorParser } from "../packages/bridge/src/scenario/entity-nbt-selector.ts";

const parse = selectorParser();

it.each([
  ["scoreboard players add #a b 1", "scoreboard players add"],
  ["tag @e[tag=a,limit=1] add b", "tag @e add"],
  ["execute as @e[type=marker,tag=a] if data entity @s {data:{b:\"\"}} at @s run function a:b", "as @e | if data entity @s | at @s → function"],
  ["execute positioned ~1 ~ ~ as @e[tag=a,distance=..0.01,sort=nearest,limit=1] store result entity @s data.c byte 1 run function a:b {c:\"d\"}", "positioned | as @e[near] | store entity → function (macro)"],
  ["execute if score a b matches 1.. run return run scoreboard players set a b 1", "if score → return run scoreboard players set"],
  ["data modify entity @s data.a set from entity @s data.b", "data modify entity @s set from entity @s"],
])("gives the form of %s without its names (#1833)", (source, form) => { expect(lineShape(parse(source))).toBe(form); });
